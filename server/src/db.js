import mongoose from 'mongoose';
import { missionsSeed } from './data/missionsSeed.js';
import * as models from './models/index.js';

export async function connectDb(uri, dbName) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 10_000, socketTimeoutMS: 30_000, maxPoolSize: 10 });
  // Os índices únicos fazem parte das regras: o servidor só sobe com eles prontos.
  await Promise.all(Object.values(models).map((m) => m.init()));
}

export async function seedMissions() {
  const { Mission } = models;
  await Mission.bulkWrite(
    missionsSeed.map((m) => ({
      updateOne: {
        filter: { key: m.key },
        update: { $set: { category: m.category, text: m.text, tip: m.tip ?? null, freeSwap: Boolean(m.freeSwap) }, $setOnInsert: { active: true } },
        upsert: true,
      },
    })),
    { ordered: false },
  );
  return missionsSeed.length;
}

export const disconnectDb = () => mongoose.disconnect();
