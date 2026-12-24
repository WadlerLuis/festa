import { MongoMemoryServer } from 'mongodb-memory-server-core';

/** Um MongoDB real para toda a suíte; cada arquivo usa um database próprio. */
export default async function setup(project) {
  const mongo = await MongoMemoryServer.create();
  project.provide('mongoUri', mongo.getUri());
  return () => mongo.stop();
}
