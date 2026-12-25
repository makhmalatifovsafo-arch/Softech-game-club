import {cpSync} from 'node:fs';
import {join} from 'node:path';

// clubSetup uses the same pure geometry modules in Node and the cashier UI.
// Never copy the working database, its marker, backups or environment files.
export function copyCashierFiles(dir, source='src', withSchema=false) {
  const files=[source,'public/club-setup-geometry.js','public/desk-layout.js'];
  if(withSchema)files.push('schema.sql','package.json');
  for(const file of files)cpSync(join('NetCafeServer',file),join(dir,file),{recursive:true});
}
