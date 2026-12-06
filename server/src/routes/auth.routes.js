import { asyncRouter } from "../utils/asyncRouter.js";
import { z } from "zod";
import { imageField } from "../utils/validators.js";
import { User } from "../models/User.js";
import { signToken } from "../services/token.js";
import { auth, BLOCKED_MESSAGE } from "../middleware/auth.js";
import { sendMail } from "../services/mailer.js";
import { Report } from "../models/Report.js";
import { FoodDonation } from "../models/FoodDonation.js";
import { AuditLog } from "../models/AuditLog.js";
import mongoose from "mongoose";

const router = asyncRouter();

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(128),
  role: z.enum(["citizen", "association", "restaurant"]).default("citizen"),
  consentRgpd: z.literal(true),
  firstName: z.string().trim().max(100).optional(),
  lastName: z.string().trim().max(100).optional(),
  prenom: z.string().trim().max(100).optional(),
  nom: z.string().trim().max(100).optional(),
  organizationName: z.string().trim().max(200).optional(),
  sirenSiret: z.string().trim().max(20).optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(300).optional(),
  services: z.array(z.enum(["hygiene", "clothes", "food", "shelter", "health", "psychological", "other"])).max(7).optional(),
  interventionZone: z
    .object({
      center: z.object({ coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]) }),
      radiusKm: z.number().min(0).max(100)
    })
    .optional(),
  helloAssoUrl: z.string().url().max(500).regex(/^https:\/\//i).optional()
});

router.post("/register", async (req, res) => {
  const data = registerSchema.parse(req.body);
  const exists = await User.findOne({ email: data.email });
  if (exists) return res.status(409).json({ message: "Email deja utilise." });
  const passwordHash = await User.hashPassword(data.password);
  // Citizens are immediately active. Associations and restaurants require admin validation.
  const status = data.role === "citizen" ? "active" : "pending";

  // Build intervention zone:
  // - Associations: user provides center + radius
  // - Restaurants: user provides coordinates; radius is 0 (point location for geo-matching)
  let interventionZone;
  if (data.interventionZone) {
    interventionZone = {
      center: { type: "Point", coordinates: data.interventionZone.center.coordinates },
      radiusKm: data.interventionZone.radiusKm
    };
  }

  const firstName = data.firstName || data.prenom || undefined;
  const lastName = data.lastName || data.nom || undefined;

  const user = await User.create({
    ...data,
    firstName,
    lastName,
    passwordHash,
    status,
    interventionZone
  });

  // Send welcome/pending notification email
  if (data.role === "citizen") {
    const greeting = firstName ? `${firstName} ${lastName || ""}`.trim() : "";
    await sendMail({
      to: data.email,
      subject: "Bienvenue sur SOS Link",
      text: `Bonjour${greeting ? " " + greeting : ""},\n\nVotre compte citoyen SOS Link a ete cree avec succes. Vous pouvez maintenant signaler des personnes en difficulte en Ile-de-France.\n\nMerci pour votre engagement solidaire.\n\nL'equipe SOS Link`
    }).catch(() => {});
  } else {
    await sendMail({
      to: data.email,
      subject: "Inscription SOS Link — En attente de validation",
      text: `Bonjour ${data.organizationName || ""},\n\nVotre inscription sur SOS Link a bien ete recue. Votre compte est en attente de validation par notre administrateur. Vous recevrez un email de confirmation une fois votre compte active.\n\nL'equipe SOS Link`
    }).catch(() => {});
  }

  res.status(201).json({ token: signToken(user), user: sanitize(user) });
});

router.post("/login", async (req, res) => {
  const data = z.object({ email: z.string().trim().toLowerCase().email().max(254), password: z.string().min(1).max(128) }).parse(req.body);
  const user = await User.findOne({ email: data.email, deletedAt: { $exists: false } });
  if (!user || !(await user.comparePassword(data.password))) return res.status(401).json({ message: "Identifiants invalides." });
  if (user.status === "rejected") return res.status(403).json({ message: BLOCKED_MESSAGE });
  res.json({ token: signToken(user), user: sanitize(user) });
});

router.get("/me", auth, (req, res) => res.json({ user: req.user }));

const profileUpdateSchema = z.object({
  email: z.string().trim().email().max(254).optional(),
  organizationName: z.string().max(200).optional(),
  phone: z.string().max(40).optional(),
  address: z.string().max(300).optional(),
  // Avatar: empty, HTTPS URL or base64 image data URI (max ~3 MB).
  avatarUrl: imageField(4_000_000, { allowEmpty: true }),
  services: z.array(z.enum(["hygiene", "clothes", "food", "shelter", "health", "psychological", "other"])).max(7).optional(),
  radiusKm: z.number().min(1).max(100).optional(),
  // Position du local [longitude, latitude], choisie sur la carte (associations et commerces).
  interventionCenter: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).optional(),
  helloAssoUrl: z.string().max(500).refine((v) => v === "" || /^https:\/\/\S+$/i.test(v), "URL HTTPS requise.").optional()
});

router.patch("/profile", auth, async (req, res) => {
  const data = profileUpdateSchema.parse(req.body);
  const updates = {};

  if (data.email !== undefined && data.email.toLowerCase() !== req.user.email.toLowerCase()) {
    const existing = await User.findOne({
      email: data.email.toLowerCase().trim(),
      _id: { $ne: req.user._id },
      deletedAt: { $exists: false }
    });
    if (existing) {
      return res.status(409).json({ message: "Cette adresse e-mail est déjà associée à un autre compte." });
    }
    updates.email = data.email.toLowerCase().trim();
  }

  if (data.organizationName !== undefined) updates.organizationName = data.organizationName.trim();
  if (data.phone !== undefined) updates.phone = data.phone.trim();
  if (data.address !== undefined) updates.address = data.address.trim();
  if (data.avatarUrl !== undefined) updates.avatarUrl = data.avatarUrl;
  if (data.services !== undefined && req.user.role === "association") updates.services = data.services;
  if (data.helloAssoUrl !== undefined) updates.helloAssoUrl = data.helloAssoUrl.trim();
  if (data.radiusKm !== undefined && req.user.role === "association") {
    updates["interventionZone.radiusKm"] = data.radiusKm;
  }
  if (data.interventionCenter && ["association", "restaurant"].includes(req.user.role)) {
    updates["interventionZone.center"] = { type: "Point", coordinates: data.interventionCenter };
    // Zone créée pour la première fois : rayon par défaut (5 km pour une association, point fixe pour un commerce).
    if (req.user.interventionZone?.radiusKm === undefined && updates["interventionZone.radiusKm"] === undefined) {
      updates["interventionZone.radiusKm"] = req.user.role === "association" ? 5 : 0;
    }
  }

  const updated = await User.findByIdAndUpdate(req.user._id, { $set: updates }, { new: true });
  res.json({ user: sanitize(updated) });
});

const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128)
});

router.patch("/password", auth, async (req, res) => {
  const data = passwordChangeSchema.parse(req.body);
  const user = await User.findById(req.user._id);
  if (!user) return res.status(404).json({ message: "Utilisateur non trouvé." });

  const valid = await user.comparePassword(data.currentPassword);
  if (!valid) {
    return res.status(400).json({ message: "Le mot de passe actuel est incorrect." });
  }

  user.passwordHash = await User.hashPassword(data.newPassword);
  await user.save();

  res.json({ message: "Mot de passe modifié avec succès." });
});

// RGPD: soft-delete the account while preserving operational history.
router.delete("/me", auth, async (req, res) => {
  await permanentlyDeleteAccount(req.user._id);
  res.status(204).send();
});

export async function permanentlyDeleteAccount(userId) {
  const accountId = new mongoose.Types.ObjectId(userId);
  await Report.deleteMany({ createdBy: accountId });
  await Report.updateMany(
    { assignedAssociations: accountId },
    { $pull: { assignedAssociations: accountId } }
  );
  await Report.updateMany(
    { "pendingStatus.requestedBy": accountId },
    { $unset: { pendingStatus: "" } }
  );
  await Report.updateMany(
    { "statusChangeHistory.requestedBy": accountId },
    { $set: { "statusChangeHistory.$[entry].requestedBy": null } },
    { arrayFilters: [{ "entry.requestedBy": accountId }] }
  );
  await Report.updateMany(
    { "statusChangeHistory.reviewedBy": accountId },
    { $set: { "statusChangeHistory.$[entry].reviewedBy": null } },
    { arrayFilters: [{ "entry.reviewedBy": accountId }] }
  );
  await FoodDonation.deleteMany({ restaurant: accountId });
  await FoodDonation.updateMany(
    { assignedAssociation: accountId },
    { $unset: { assignedAssociation: "" }, $set: { status: "declared" } }
  );
  await AuditLog.updateMany({ actor: accountId }, { $set: { actor: null } });
  await User.deleteOne({ _id: accountId });
}

function sanitize(user) {
  const obj = user.toObject();
  delete obj.passwordHash;
  return obj;
}

export default router;
