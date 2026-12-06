import mongoose from "mongoose";

export async function connectDb(uri) {
  mongoose.set("strictQuery", true);
  await mongoose.connect(uri);
  console.log("MongoDB connected");
  await ensureIndexes();
}

// Les index 2dsphere (positions des signalements et zones des associations) sont
// indispensables : sans eux, chaque signalement et chaque don échoue ($nearSphere).
// Mongoose les crée en arrière-plan et avale les erreurs ; on les crée ici
// explicitement pour qu'un échec apparaisse clairement dans les logs.
async function ensureIndexes() {
  for (const name of ["User", "Report", "FoodDonation"]) {
    const model = mongoose.models[name];
    if (!model) continue;
    try {
      await model.createIndexes();
    } catch (error) {
      console.error(`[INDEX] Impossible de créer les index de ${name} :`, error.message);
    }
  }
}
