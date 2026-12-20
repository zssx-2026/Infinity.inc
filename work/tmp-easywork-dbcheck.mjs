
import path from 'node:path';
import { createRequire } from 'node:module';
const root = 'D:/dev/aiew/EasyWork';
const require = createRequire(root + '/package.json');
const Database = require('better-sqlite3');
const db = new Database(path.join(root, 'data/easywork.db'), { readonly: true });
for (const t of ['workspaces','events','tokens']) {
  console.log(t, JSON.stringify(db.prepare('PRAGMA table_info(' + t + ')').all().map(c => c.name)));
}
console.log('events rows:', db.prepare('SELECT COUNT(*) c FROM events').get().c);
console.log('workspaces:', JSON.stringify(db.prepare('SELECT id,name,preset,status,progress FROM workspaces').all()));
db.close();
