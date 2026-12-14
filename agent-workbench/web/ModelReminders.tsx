import { createContext, useContext, type ReactElement } from 'react';
import { Clock3 } from 'lucide-react';
import { reminderDuration, type ModelReminder, type TaskSummary } from '../shared/contracts';

export const ReminderContext = createContext<ModelReminder[]>([]);

interface ReminderProps {
    tasks?: TaskSummary[];

    choose?: (id: string) => void;
}

export function ModelReminders({ tasks, choose }: ReminderProps): ReactElement {

    const reminders = useContext(ReminderContext);
    const rows: ReactElement[] = [];

    for (const reminder of reminders) {
        // 弹窗内只显示不属于后台任务的交互式调用，避免跳转时丢失用户输入。
        if (    !tasks
            &&  reminder.taskId) {
            continue;
        }

        let link;

        if (    tasks
            &&  choose) {
            for (const task of tasks) {
                if (task.id === reminder.taskId) {
                    link = <button type="button" onClick={choose.bind(null, task.id)}>「{task.title}」</button>;
                    break;
                }
            }
        }

        rows.push(<div key={rows.length}>
            <Clock3 size={16} aria-hidden="true" />
            <span>{link}{reminder.name} 连续无有效输出已满 {reminderDuration(reminder.minutes)}，仍在等待回复。</span>
        </div>);
    }

    return <div className="model-reminders" role="status">{rows}</div>;
}
