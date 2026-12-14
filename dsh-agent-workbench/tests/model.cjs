const { readFileSync, appendFileSync } = require('node:fs');
const { join } = require('node:path');

function publish(reply) {

    console.log(JSON.stringify(reply));
}

function run() {

    const input = readFileSync(0, 'utf8').trim();
    const model = process.argv[process.argv.indexOf('--model') + 1];
    const token = /[0-9a-f-]{36}$/.exec(input);
    const response = { model, sessionId: 'mock-' + model, text: '' };

    if (token) {
        response.text = token[0];
        publish(response);
    } else {
        const packet = JSON.parse(input.split('\n').at(-1));
        const reply = { proof: packet.proof };
        const stage = packet.stage;
        appendFileSync(join(process.env.HOME, 'steps'), model + '/' + stage + '\n');

        if (stage === 'plan') {
            reply.plan = 'Plan A';
        } else if (stage === 'code') {
            reply.result = 'Result A';
        } else {
            reply.verdict = 'accept';
            reply.reason = 'Verified ' + stage;
        }

        response.text = JSON.stringify(reply);

        if (stage === 'plan') {
            setTimeout(publish, 1800, response);
        } else {
            publish(response);
        }
    }
}

if (process.argv[2] === '--version') {
    console.log('fixture 1.0');
} else if (process.argv[2] === '--help') {
    console.log('run --model --resume');
} else {
    run();
}
