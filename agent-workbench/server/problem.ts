export class Problem extends Error {
    public constructor(public readonly status: number, message: string) {

        super(message);
        this.name = 'Problem';
    }
}
