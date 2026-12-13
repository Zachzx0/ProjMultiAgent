export interface ProjectCommand {
    file: string;

    args: string[];

    cwd: string;

    minutes: number;
}

export interface ProjectProfile {
    name: string;

    build?: ProjectCommand;

    test?: ProjectCommand;
}

export interface ProfileInfo {
    profile?: ProjectProfile;

    revision: string;

    bChanged: boolean;

    preset: string;
}

export interface ProjectRecommendation {
    profile: ProjectProfile;

    rationale: string;
}

function displayArgument(value: string): string {

    return /[\s"]/.test(value) || !value ? JSON.stringify(value) : value;
}

// 仅供显示，启动进程时始终使用原始参数数组。
export function commandLabel(command: ProjectCommand): string {

    return [command.file, ...command.args].map(displayArgument).join(' ');
}

function step(file: string, args: string[], minutes = 30): ProjectCommand {

    return { file, args, cwd: '.', minutes };
}

export function presetProfile(preset: string): ProjectProfile {

    let profile: ProjectProfile;

    if (preset === 'npm') {
        profile = { name: 'Node.js · npm', build: step('npm', ['run', 'build'], 10), test: step('npm', ['test'], 10) };
    } else if (preset === 'unreal') {
        profile = {
            name: 'Unreal Engine',
            build: step('Engine\\Build\\BatchFiles\\Build.bat', ['MyGameEditor', 'Win64', 'Development', '-Project=MyGame.uproject'], 60),
            test: step('UnrealEditor-Cmd.exe', ['MyGame.uproject', '-unattended', '-nop4', '-ExecCmds=Automation RunTests MyGame',
                '-TestExit=Automation Test Queue Empty', '-stdout'])
        };
    } else if (preset === 'unity') {
        profile = {
            name: 'Unity',
            build: step('Unity.exe', ['-batchmode', '-quit', '-projectPath', '.', '-buildTarget', 'Win64',
                '-executeMethod', 'BuildScripts.BuildWindows', '-logFile', '-'], 60),
            test: step('Unity.exe', ['-batchmode', '-projectPath', '.', '-runTests', '-testPlatform', 'EditMode',
                '-testResults', 'TestResults.xml', '-logFile', '-'])
        };
    } else if (preset === 'cmake') {
        profile = {
            name: 'CMake', build: step('cmake', ['--build', 'build']),
            test: step('ctest', ['--test-dir', 'build', '--output-on-failure', '--no-tests=error'])
        };
    } else if (preset === 'dotnet') {
        profile = { name: '.NET', build: step('dotnet', ['build']), test: step('dotnet', ['test']) };
    } else {
        profile = { name: '自定义', build: step('', []), test: step('', []) };
    }

    return profile;
}
