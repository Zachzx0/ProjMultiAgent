export interface Model {
  id: string;

  efforts: string[];

  bImages?: boolean;
}

export interface Capability {
  models: Model[];

  skills: string[];

  tools: string[];

  bPlan: boolean;

  active: string;
}

export interface Question {
  id: string;

  question: string;

  choices: string[];

  bSecret: boolean;
}

export interface Prompt {
  key: string;

  kind: string;

  title: string;

  detail: string;

  questions: Question[];
}

export interface Waiting {
  key: string;

  preview: string;
}

export interface Live {
  bOwned: boolean;

  bRecoverable: boolean;

  blocked: string;

  runtime: string;

  turnId: string;

  output: string;

  startedAt?: number;

  issue: string;

  prompts: Prompt[];

  queue: Waiting[];

  used: number;

  context: number;
}

export interface Attachment {
  name: string;

  body: string;

  bImage: boolean;
}

export interface Input {
  id: string;

  requestId: string;

  message: string;

  mode: string;

  model: string;

  effort: string;

  permission?: string;

  bWrite: boolean;

  bPlan: boolean;

  expectedTurnId: string;

  attachments: Attachment[];

  skills: string[];
}

export function initialLive(): Live {

  return {
    bOwned: false, bRecoverable: false, blocked: '', runtime: 'unknown', turnId: '', issue: '', output: '',
    prompts: [], queue: [], used: 0, context: 0,
  };
}
