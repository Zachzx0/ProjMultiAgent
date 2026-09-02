import "./styles.css";
import {
  Canvas2DRenderer,
  CompositeRuntime,
  ThreeRenderer,
  TimelinePlayer,
  type Lesson,
  type LessonFrame,
  type LessonRuntime,
  type PlayerState,
  type RendererKind,
} from "@tutorial-anim";
import animationConfig from "../animation.config.json";
import { lessons } from "./lessons";

type FilterKind = "all" | RendererKind;

interface TeachingElements {
  stepTitle: HTMLElement;
  narration: HTMLElement;
  variables: HTMLElement;
  code: HTMLElement;
}

class TeachingRuntime implements LessonRuntime {
  private source = "";

  constructor(private readonly elements: TeachingElements) {}

  setSource(source: string): void {
    this.source = source;
    this.renderCode([]);
  }

  reset(): void {
    this.elements.stepTitle.textContent = "准备开始";
    this.elements.narration.textContent = "点击播放，或使用左右方向键逐步观察。";
    this.elements.variables.replaceChildren(makeEmptyValue("变量将在这里出现"));
    this.renderCode([]);
  }

  begin(frame: LessonFrame): void {
    this.elements.stepTitle.textContent = frame.title;
    this.elements.narration.textContent = frame.narration;
    this.renderVariables(frame.variables ?? {});
    this.renderCode(frame.codeLines ?? []);
  }

  render(_frame: LessonFrame, _progress: number): void {}
  finish(_frame: LessonFrame): void {}

  private renderVariables(variables: Record<string, string | number>): void {
    const entries = Object.entries(variables);
    if (!entries.length) {
      this.elements.variables.replaceChildren(makeEmptyValue("本步骤没有变量更新"));
      return;
    }
    const chips = entries.map(([key, value]) => {
      const chip = document.createElement("div");
      chip.className = "variable-chip";
      const name = document.createElement("span");
      name.textContent = key;
      const content = document.createElement("strong");
      content.textContent = String(value);
      chip.append(name, content);
      return chip;
    });
    this.elements.variables.replaceChildren(...chips);
  }

  private renderCode(activeLines: number[]): void {
    const active = new Set(activeLines);
    const rows = this.source.split("\n").map((line, index) => {
      const row = document.createElement("span");
      row.className = active.has(index + 1) ? "code-line is-active" : "code-line";
      const number = document.createElement("i");
      number.textContent = String(index + 1).padStart(2, "0");
      const code = document.createElement("code");
      code.textContent = line || " ";
      row.append(number, code);
      return row;
    });
    this.elements.code.replaceChildren(...rows);
  }
}

const elements = {
  projectTitle: required("#project-title"),
  lessonList: required("#lesson-list"),
  lessonCount: required("#lesson-count"),
  stage: required("#stage"),
  emptyStage: required("#empty-stage"),
  lessonTitle: required("#lesson-title"),
  lessonEyebrow: required("#lesson-eyebrow"),
  lessonSummary: required("#lesson-summary"),
  rendererBadge: required("#renderer-badge"),
  stepTitle: required("#step-title"),
  narration: required("#narration"),
  variables: required("#variables"),
  code: required("#code"),
  reset: required<HTMLButtonElement>("#reset"),
  play: required<HTMLButtonElement>("#play"),
  back: required<HTMLButtonElement>("#back"),
  next: required<HTMLButtonElement>("#next"),
  scrubber: required<HTMLInputElement>("#scrubber"),
  counter: required("#step-counter"),
  stepName: required("#step-name"),
  speed: required<HTMLSelectElement>("#speed"),
};

let player: TimelinePlayer | undefined;
let activeLesson: Lesson | undefined;
let activeFilter: FilterKind = "all";
let unsubscribe: (() => void) | undefined;

elements.projectTitle.textContent = animationConfig.title;
elements.reset.addEventListener("click", () => player?.seek(0));
elements.play.addEventListener("click", () => player?.toggle());
elements.back.addEventListener("click", () => player?.stepBack());
elements.next.addEventListener("click", () => player?.stepForward());
elements.scrubber.addEventListener("input", () => player?.seek(Number(elements.scrubber.value)));
elements.speed.addEventListener("change", () => player?.setSpeed(Number(elements.speed.value)));

document.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    const requested = button.dataset.filter;
    if (requested !== "all" && requested !== "canvas2d" && requested !== "three") return;
    activeFilter = requested;
    document.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach((candidate) => {
      candidate.classList.toggle("is-active", candidate === button);
    });
    renderLessonList();
  });
});

window.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
  if (event.code === "Space") {
    event.preventDefault();
    player?.toggle();
  }
  if (event.code === "ArrowLeft") player?.stepBack();
  if (event.code === "ArrowRight") player?.stepForward();
  if (event.code === "Home") {
    event.preventDefault();
    player?.seek(0);
  }
});

window.addEventListener("beforeunload", () => disposePlayer());

function filteredLessons(): Lesson[] {
  return activeFilter === "all"
    ? lessons
    : lessons.filter((lesson) => lesson.renderer === activeFilter);
}

function renderLessonList(): void {
  const visible = filteredLessons();
  elements.lessonCount.textContent = String(visible.length).padStart(2, "0");
  if (!visible.length) {
    const empty = document.createElement("p");
    empty.className = "empty-list";
    empty.textContent = lessons.length
      ? "当前维度没有课程。"
      : "尚未定义课程。starter 可以直接构建。";
    elements.lessonList.replaceChildren(empty);
    showEmptyWorkspace();
    return;
  }

  const buttons = visible.map((lesson, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "lesson-button";
    button.dataset.lessonId = lesson.id;
    button.classList.toggle("is-active", lesson.id === activeLesson?.id);

    const number = document.createElement("span");
    number.className = "lesson-number";
    number.textContent = String(index + 1).padStart(2, "0");
    const copy = document.createElement("span");
    const title = document.createElement("strong");
    title.textContent = lesson.title;
    const summary = document.createElement("small");
    summary.textContent = lesson.summary;
    copy.append(title, summary);
    const renderer = document.createElement("i");
    renderer.textContent = lesson.renderer === "three" ? "3D" : "2D";
    button.append(number, copy, renderer);
    button.addEventListener("click", () => selectLesson(lesson));
    return button;
  });
  elements.lessonList.replaceChildren(...buttons);

  if (!activeLesson || !visible.some((lesson) => lesson.id === activeLesson?.id)) {
    selectLesson(visible[0]);
  }
}

function selectLesson(lesson: Lesson): void {
  disposePlayer();
  activeLesson = lesson;
  elements.stage.replaceChildren();
  elements.lessonTitle.textContent = lesson.title;
  elements.lessonEyebrow.textContent = lesson.eyebrow;
  elements.lessonSummary.textContent = lesson.summary;
  elements.rendererBadge.textContent = lesson.renderer === "three" ? "THREE.JS / WEBGL" : "CANVAS 2D";

  try {
    const visualRuntime: LessonRuntime =
      lesson.renderer === "three"
        ? new ThreeRenderer(elements.stage)
        : new Canvas2DRenderer(elements.stage);
    const teachingRuntime = new TeachingRuntime({
      stepTitle: elements.stepTitle,
      narration: elements.narration,
      variables: elements.variables,
      code: elements.code,
    });
    teachingRuntime.setSource(lesson.code);
    player = new TimelinePlayer(new CompositeRuntime([visualRuntime, teachingRuntime]));
    player.load(lesson.frames);
    player.setSpeed(Number(elements.speed.value));
    unsubscribe = player.subscribe(renderPlayerState);
    setControlsEnabled(Boolean(lesson.frames.length));
  } catch (error) {
    const message = document.createElement("p");
    message.className = "stage-error";
    message.textContent = error instanceof Error ? error.message : "无法创建动画运行时。";
    elements.stage.replaceChildren(message);
    elements.narration.textContent = "渲染器初始化失败，请检查浏览器的 Canvas/WebGL 支持。";
    setControlsEnabled(false);
  }
  renderLessonListSelection();
}

function renderLessonListSelection(): void {
  elements.lessonList.querySelectorAll<HTMLButtonElement>(".lesson-button").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.lessonId === activeLesson?.id);
  });
}

function renderPlayerState(state: PlayerState): void {
  elements.play.textContent = state.playing ? "Ⅱ" : "▶";
  elements.play.setAttribute("aria-label", state.playing ? "暂停" : "播放");
  elements.scrubber.max = String(state.total);
  elements.scrubber.value = String(state.index);
  elements.counter.textContent = `${String(Math.min(state.index, state.total)).padStart(2, "0")} / ${String(state.total).padStart(2, "0")}`;
  elements.stepName.textContent = state.index >= state.total ? "播放完成" : state.frame?.title ?? "准备开始";
  const percent = state.total ? ((state.index + state.progress) / state.total) * 100 : 0;
  elements.scrubber.style.setProperty("--progress", `${percent}%`);
}

function showEmptyWorkspace(): void {
  disposePlayer();
  activeLesson = undefined;
  const filterIsEmpty = lessons.length > 0;
  elements.stage.replaceChildren(elements.emptyStage);
  elements.lessonTitle.textContent = filterIsEmpty ? "当前维度没有课程" : "尚未添加动画";
  elements.lessonEyebrow.textContent = filterIsEmpty ? "筛选为空" : "等待课程";
  elements.lessonSummary.textContent = filterIsEmpty
    ? "请选择“全部”或另一个已有维度。"
    : "在 src/lessons.ts 中加入经过验证的 Lesson。";
  elements.rendererBadge.textContent = "READY";
  elements.stepTitle.textContent = "准备开始";
  elements.narration.textContent = filterIsEmpty
    ? "当前筛选没有可播放内容。"
    : "课程生成后可播放、单步、回退、跳转和调整倍速。";
  elements.variables.replaceChildren(makeEmptyValue("变量将在这里出现"));
  elements.code.replaceChildren();
  renderPlayerState({ index: 0, total: 0, playing: false, progress: 0, speed: 1 });
  setControlsEnabled(false);
}

function disposePlayer(): void {
  unsubscribe?.();
  unsubscribe = undefined;
  player?.destroy();
  player = undefined;
}

function setControlsEnabled(enabled: boolean): void {
  elements.reset.disabled = !enabled;
  elements.play.disabled = !enabled;
  elements.back.disabled = !enabled;
  elements.next.disabled = !enabled;
  elements.scrubber.disabled = !enabled;
  elements.speed.disabled = !enabled;
}

function makeEmptyValue(text: string): HTMLElement {
  const value = document.createElement("span");
  value.className = "empty-value";
  value.textContent = text;
  return value;
}

function required<T extends HTMLElement = HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing required element: ${selector}`);
  return element;
}

renderLessonList();
