import React from 'react';

const shapes: Record<string, string> = {
    chat: 'M15 11a2 2 0 0 1-2 2H7l-4 3V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z M19 9h1a1 1 0 0 1 1 1v11l-4-3h-6a2 2 0 0 1-2-2',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0z M15 15l6 6',
    plus: 'M12 4v16M4 12h16',
    close: 'M6 6l12 12M18 6 6 18',
    panel: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2zM9 3v18',
    refresh: 'M20 5v5h-5 M20 10A8 8 0 1 0 19.6 15',
    members: 'M15 20a6 6 0 0 0-12 0 M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM16 4q6 4 0 8M17 14q4 1 4 6',
    more: 'M6 9l6 6 6-6',
    note: 'M15 3H5v18h14V7zM14 3v5h5M9 12h6M9 16h4',
    console: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2zM7 9l3 3-3 3M13 15h4',
    sliders: 'M3 7h4m5 0h9M3 17h9m5 0h4M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0zM17 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0z',
    lock: 'M6 10h12a1 1 0 0 1 1 1v9H5v-9a1 1 0 0 1 1-1zM8 10V7a4 4 0 0 1 8 0v3M12 14v2',
    send: 'M3 4l18 8-18 8 3-8zM6 12h14',
    flow: 'M3 4h7v7H3zM14 13h7v7h-7zM6 11v3q0 3 3 3h5',
    layers: 'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
    cube: 'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10',
    feather: 'M3 21l12-12M6 18v-6l8-8a4.25 4.25 0 0 1 6 6l-8 8H6M12 14h4',
    code: 'M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16',
};

interface IconProps {
    name: string;

    size?: number;
}

export function Icon({ name, size = 18 }: IconProps): React.ReactElement {

    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d={shapes[name]} />
    </svg>;
}
