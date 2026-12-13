import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Windows CLI helpers may keep their working directory open briefly after the CLI exits.
export class SampleDirectory implements AsyncDisposable {
    private readonly directory: ReturnType<typeof mkdtempDisposableSync>;

    public readonly path: string;

    public constructor(label: string) {

        this.directory = mkdtempDisposableSync(join(tmpdir(), 'awb-' + label + '-'));
        this.path = this.directory.path;
    }

    public async [Symbol.asyncDispose](): Promise<void> {

        for (const pause of [0, 150, 350, 800, 1500]) {

            if (pause) {
                await delay(pause);
            }

            try {
                this.directory.remove();
                break;
            } catch (error) {
                if (pause === 1500) {
                    const code = (error as NodeJS.ErrnoException).code ?? 'UNKNOWN';
                    console.warn('暂时无法清理 CLI 测试目录', this.path, code);
                }
            }
        }
    }
}
