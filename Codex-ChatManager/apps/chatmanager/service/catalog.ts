import {
  preferenceSchema, providers, requireChoice, unavailable, type Agents, type Capability, type Profile,
} from '../../../packages/chatmanager/work';
import { errorText } from '../../../packages/chatmanager/protocol';
import type { Provider } from './provider';
import type { LibraryStore } from './library';

export class ModelCatalog {
  private readonly store: LibraryStore;

  private readonly provider: Provider;

  private readonly tools = new Map<string, Capability>();

  public constructor(store: LibraryStore, provider: Provider) {

    this.store = store;
    this.provider = provider;

    for (const name of providers) {
      this.tools.set(name, unavailable(name));
    }
  }

  public snapshot(warning: string): Agents {

    return { ...this.store.preferences(), available: [...this.tools.values()], theme: this.store.theme(), warning };
  }

  public check(profile: Profile) {

    const capability = this.tools.get(profile.tool);

    if (!capability) {
      throw new Error('不支持的工具。');
    }

    requireChoice(capability, profile);
  }

  public setDefault(project: string, input: Record<string, unknown>) {

    const command = preferenceSchema.parse(input);

    if (command.profile) {
      this.check(command.profile);
    }

    this.store.setDefault(project, command.id, command.version, command.stage, command.profile);
  }

  public probe(tool: string) {

    const previous = this.tools.get(tool);

    if (previous) {
      if (previous.status !== '检测中') {
        const item = unavailable(tool);
        item.status = '检测中';
        this.tools.set(tool, item);
        void this.detect(item);
      }
    }
  }

  private async detect(item: Capability) {

    try {
      const result = await this.provider.detect(item.tool);
      this.tools.set(item.tool, result);
    } catch (error) {
      item.status = '不可用';
      item.error = errorText(error);
    }
  }
}
