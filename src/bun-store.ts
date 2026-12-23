// Local test adapter only. Production state lives in Workers Durable Objects.
import { Database } from "bun:sqlite";
import { StoreBase, DeskError } from "./core";
export class Store extends StoreBase {
  constructor(file: string) {
    const db = new Database(file, { create: true });
    const magic = 0x4a44534b;
    const id = (db.query("PRAGMA application_id").get() as any).application_id;
    const n = (db.query("SELECT count(*) n FROM sqlite_master WHERE type='table'").get() as any).n;
    if (id !== magic && (id !== 0 || n !== 0)) {
      db.close();
      throw new DeskError("Refusing a foreign database");
    }
    if (id !== magic) db.exec("PRAGMA application_id=" + magic);
    db.exec("PRAGMA journal_mode=WAL;PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON;");
    super(db);
  }
}
