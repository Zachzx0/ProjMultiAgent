import React from 'react';
import { isReviewLimit, type ReviewModes, type Settings, type TaskSnapshot } from './contracts';
import { canContinueReview, reviewFields, ReviewKind, reviewKind, reviewLimit, taskReviewKinds } from './reviews';

// 旧任务保存的提示把代码复审也称为成果复审。当前进度按快照显示，历史消息保留原文。
export function reviewProgressText(task: TaskSnapshot, limitText: string): string {

    const { execution, status } = task;
    let message = '';

    if (execution) {
        message = execution.message;

        if (status === 'awaiting_review') {
            if (canContinueReview(execution)) {
                const limit = reviewLimit(execution.settings, reviewKind(execution));
                message = limitText.replace('%n', String(limit));
            }
        }
    }

    return message;
}

interface TaskReviewProps {
    directory: string;

    modes: ReviewModes;

    labels: Record<ReviewKind, string>;

    title: string;

    onChange(modes: ReviewModes): void;
}

export class TaskReviewSettings extends React.Component<TaskReviewProps> {
    public render(): React.ReactElement {

        const { directory, modes, labels, title } = this.props;
        const choices = [];

        for (const kind of taskReviewKinds(directory)) {
            const { mode } = reviewFields[kind];

            choices.push(<label key={mode} className="review-mode">
                <input type="checkbox" name={mode} checked={modes[mode] === true}
                    onChange={this.change.bind(this, kind)} />
                {labels[kind]}
            </label>);
        }

        return <fieldset className="task-review-settings">
            <legend>{title}</legend>
            {choices}
        </fieldset>;
    }

    private change(kind: ReviewKind, event: React.ChangeEvent<HTMLInputElement>): void {

        const { modes, onChange } = this.props;
        onChange({ ...modes, [reviewFields[kind].mode]: event.currentTarget.checked });
    }
}

interface ReviewSettingsProps {
    settings: Settings;

    original: Settings;

    labels: Record<ReviewKind, string>;

    limitSuffix: string;

    continuous: string;

    bDisabled: boolean;

    onChange(settings: Settings): void;
}

export class ReviewSettings extends React.Component<ReviewSettingsProps> {
    public render(): React.ReactElement {

        const { settings, labels, limitSuffix, continuous, bDisabled } = this.props;
        const rows = [];

        for (const kind of Object.values(ReviewKind)) {
            const { mode, limit } = reviewFields[kind];
            const bContinuous = settings[mode] === true;
            const change = this.change.bind(this, kind);
            const rounds = reviewLimit(settings, kind);
            let bLimitDisabled = bDisabled;

            if (!bLimitDisabled) {
                bLimitDisabled = bContinuous;
            }

            rows.push(<div className="review-setting" key={kind}>
                <label className="review-limit">{labels[kind]}{limitSuffix}
                    <input type="number" min={1} max={20} required name={limit} value={Number.isNaN(rounds) ? '' : rounds}
                        disabled={bLimitDisabled} onChange={change} />
                </label>
                <label className="review-mode">
                    <input type="checkbox" name={mode} checked={bContinuous} disabled={bDisabled}
                        aria-label={labels[kind] + ' · ' + continuous} onChange={change} />
                    {continuous}
                </label>
            </div>);
        }

        return <div className="review-settings">{rows}</div>;
    }

    private change(kind: ReviewKind, event: React.ChangeEvent<HTMLInputElement>): void {

        const { settings, original, onChange } = this.props;
        const { mode, limit } = reviewFields[kind];
        const input = event.currentTarget;

        // 首次编辑旧设置时先拆分两个上限，避免修改代码轮数时联动成果轮数。
        const next = { ...settings, resultReviewLimit: reviewLimit(settings, ReviewKind.Result) };

        if (input.name === mode) {
            next[mode] = input.checked;

            if (!isReviewLimit(next[limit])) {
                next[limit] = reviewLimit(original, kind);
            }
        } else {
            next[limit] = input.valueAsNumber;
        }

        onChange(next);
    }
}
