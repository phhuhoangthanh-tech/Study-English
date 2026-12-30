import path from 'node:path';
import { openDatabase, seedDatabase } from './db.js';

const dbPath = process.env.DB_PATH ?? path.resolve(process.cwd(), 'data/echostep.sqlite');
const { db, close } = openDatabase(dbPath);
const result = seedDatabase(db);
console.log(`[EchoStep Seed] OK — ${result.lessonsSeeded} lessons ready in ${dbPath}`);
close();
