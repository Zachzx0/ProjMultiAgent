import { dirname } from 'node:path';
import { Maintenance } from '../../packages/database/maintenance';
import { HubFailure, Store } from '../../packages/database/store';
import { options } from './options';

export function maintain(command: string, value = '') {

  const config = options(false);
  const store = new Store(config.dbFile, config.source);
  const maintenance = new Maintenance(store, config.directory);
  let result: object;

  try {
    switch (command) {
      case '--backup':
        result = maintenance.backup();
        break;

      case '--restore':
        result = maintenance.restore(value);
        break;

      case '--repair-index':
        result = maintenance.repair();
        break;

      case '--check':
        result = maintenance.verify();
        break;

      case '--data-dir':
        result = { directory: dirname(config.dbFile) };
        break;

      default:
        throw new HubFailure('未知维护参数');
    }

    console.log(JSON.stringify(result, null, 2));
  } finally {
    store.close();
  }
}
