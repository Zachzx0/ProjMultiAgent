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
        let stage = packet.duty ?? packet.stage;

        if (packet.question) {
            stage = 'answer';
            response.sessionId = 'mock-dialogue';
        }

        appendFileSync(join(process.env.HOME, 'steps'), model + '/' + stage + '\n');

        if (stage === 'plan') {
            reply.plan = 'Plan A';
        } else if (stage === 'delegate') {
            reply.assignments = [{ member: 1, task: 'Produce A' }];
        } else if (stage === 'execute') {
            reply.result = 'A';
        } else if (stage === 'integrate') {
            reply.result = 'Result ' + packet.contributions[0].result;
        } else if (stage === 'answer') {
            reply.action = 'answer';
            reply.answer = 'Delivered ' + packet.result;
        } else {
            response.sessionId += '-' + stage;
            reply.verdict = 'accept';
            reply.reason = 'Verified ' + stage;
        }

        if (packet.title === 'continuous review') {
            if (    stage === 'plan_review'
                ||  stage === 'code_review') {
                response.sessionId += '-' + packet.round;
                const rounds = stage === 'plan_review' ? 2 : 3;

                if (packet.round < rounds) {
                    reply.verdict = 'revise';
                    reply.reason = 'Revise round ' + packet.round;
                }
            } else if (stage === 'execute') {
                response.sessionId += '-' + packet.round;
            }
        }

        response.text = JSON.stringify(reply);

        if (stage === 'execute') {
            if (packet.title === 'continuous review') {
                response.text = '已按本轮意见补充材料。\n\n' + response.text;
            }
        }

        if (stage === 'plan') {
            appendFileSync(join(process.env.HOME, 'plan-pids'), String(process.pid) + '\n');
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
