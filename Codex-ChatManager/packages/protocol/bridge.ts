export interface WindowInfo {
  id: string;

  label: string;

  roots: string[];

  seen: number;
}

export interface Selection {
  file: string;

  first: number;

  last: number;

  bDirty: boolean;

  text: string;
}

export function excludedFile(path: string) {

  const value = path.replaceAll('\\', '/');
  return /(?:^|\/)(?:\.env(?:\..*)?|\.ssh|\.aws|\.git|\.codex|auth\.json|credentials(?:\.json)?|id_(?:rsa|ed25519)|[^/]*\.(?:pem|key|pfx|p12))(?:\/|$)/i.test(value);
}
