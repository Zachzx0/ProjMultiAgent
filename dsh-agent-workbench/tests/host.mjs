import assert from 'node:assert/strict';
import { apply, Config } from '../dist/index.js';

class Table {
    constructor(values, schema) {

        this.values = values;
        this.schema = schema;
    }

    get(key) {

        return this.values.get(key);
    }

    async put(key, value) {

        this.values.set(key, this.schema.parse(value));
    }
}

class Domain {
    bClosed = false;

    constructor(values, spec) {

        this.links = new Table(values.links, spec.tables.links.valueSchema);
        this.shares = new Table(values.shares, spec.tables.shares.valueSchema);
        this.preferences = new Table(values.preferences, spec.tables.preferences.valueSchema);
    }

    table(name) {

        assert.ok(['links', 'preferences', 'shares'].includes(name));
        assert.ok(!this.bClosed);
        return this[name];
    }

    async close() {

        this.bClosed = true;
    }
}

export class Harness {
    values = { links: new Map(), preferences: new Map(), shares: new Map() };

    constructor(home) {

        assert.ok(home);
        this.home = home;
    }

    get(name) {

        return this[name];
    }

    fiber = { entry: { id: 'example' } };

    connection = { fetch: { register: this.register.bind(this) } };

    storageDomain = { open: this.open.bind(this) };

    async open(spec) {

        assert.match(spec.name, /^[a-z][a-z0-9_]*$/);
        this.domain = new Domain(this.values, spec);
        return this.domain;
    }

    effect(install) {

        this.dispose = install();
    }

    register(route) {

        assert.equal(route.path, '/api/agent-workbench');
        assert.deepEqual(route.methods, ['POST']);
        this.route = route;
    }

    async mount() {

        process.env.DSH_HOME = this.home;
        await apply(this, Config({}));
    }

    async unmount() {

        this.route = undefined;
        await this.dispose();
        assert.ok(this.domain.bClosed);
    }

    async call(command, expected = 200, signal = AbortSignal.timeout(15000)) {

        const request = new Request('http://localhost/api/agent-workbench', {
            signal, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command)
        });
        const response = await this.route.fetch(request);
        assert.equal(response.headers.get('authorization'), null);
        const result = await response.json();
        assert.equal(response.status, expected, JSON.stringify(result));
        return result;
    }

    async api(path, method = 'GET', data, status = 200) {

        return this.call({ action: 'request', path, method, data }, status);
    }
}
