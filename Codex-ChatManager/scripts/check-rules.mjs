import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const findings = [];
const access = new Set([ts.SyntaxKind.PublicKeyword, ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ProtectedKeyword]);
const roots = ['apps', 'packages', 'scripts', 'tests'];

function report(source, node, text) {

  const start = source.getLineAndCharacterOfPosition(node.getStart(source));
  findings.push(source.fileName + ':' + (start.line + 1) + ' ' + text);
}

function hasAccess(modifier) {

  return access.has(modifier.kind);
}

function checkSyntax(source, node) {

  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    report(source, node, 'R2 使用具名方法或模块级函数');
  } else if (ts.isFunctionDeclaration(node)) {
    if (!ts.isSourceFile(node.parent)) {
      report(source, node, 'R2 禁止嵌套函数');
    }
  } else if (ts.isUnionTypeNode(node)) {
    report(source, node, 'R12 不声明联合类型');
  } else if (ts.isOptionalChain(node)) {
    report(source, node, 'R15 禁止可选链');
  }

  if (ts.isFunctionLike(node)) {
    if (node.body) {
      const leading = source.text.slice(node.body.getStart(source), node.body.getStart(source) + 3);

      if (leading !== '{\n\n') {
        report(source, node, 'R7 函数起始空行');
      }
    }
  }

  if (source.fileName.endsWith('.ts') || source.fileName.endsWith('.tsx')) {
    if (ts.isClassElement(node) && ts.isClassLike(node.parent ?? source)) {
      const modifiers = ts.getModifiers(node) ?? [];

      if (!modifiers.some(hasAccess)) {
        report(source, node, 'R11 显式可见性');
      }
    }
  }

  if (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)) {
    if (node.type) {
      if (node.type.kind === ts.SyntaxKind.BooleanKeyword) {
        const name = node.name.getText(source);

        if (!/^b[A-Z]/.test(name)) {
          report(source, node, 'R10 布尔命名');
        }
      }
    }
  }

  ts.forEachChild(node, checkSyntax.bind(null, source));
}

function visit(directory) {

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      if (!['node_modules', 'out', 'dist', '.agent-cli'].includes(entry.name)) {
        visit(path);
      }
    } else if (/\.(?:tsx?|mjs|cjs)$/.test(entry.name)) {
      const text = readFileSync(path, 'utf8').replaceAll('\r', '');
      const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
      checkSyntax(source, source);
    }
  }
}

for (const directory of roots) {
  visit(directory);
}

if (findings.length) {
  console.error(findings.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Checked named callbacks, block openings, field names, access modifiers, unions and optional chaining.');
}
