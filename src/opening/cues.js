// Seconds on the rendered film timeline, sound, strength, stereo position.
// The opening and ending share the same demonstration, down to its footfall.
export const WIN_DURATION = 3.65;
const lesson = [
    [0.12, 'step', 0.86, 0],
    [0.5, 'whip', 1, 0.08],
    [1.54, 'land', 0.86, -0.23],
];
const opening = [
    ...lesson,
    [2.25, 'clap', 0.65, 0.32],
    [2.58, 'clap', 0.87, 0],
    [2.92, 'clap', 0.74, 0],
    // Leave the pause after the last clap and the dust puff empty.
    [4.62, 'swish', 0.48, 0],
    [5.12, 'ceramic', 0.63, 0],
    [5.78, 'ceramic', 0.82, 0],
    [6.18, 'ceramic', 0.94, 0],
    [6.26, 'puff', 1, 0],
    [7.59, 'roll', 0.8, -0.23],
    [8.05, 'roll', 0.69, 0.2],
    [8.75, 'static', 0.84, -0.3],
    [9.29, 'pad', 0.52, 0],
    [10.32, 'glint', 0.57, 0],
    [11.21, 'patter', 0.54, -0.25],
    [11.68, 'patter', 0.43, 0],
    [12.91, 'swish', 0.39, -0.18],
    [13.43, 'swish', 0.32, 0.18],
    [13.91, 'glint', 0.95, 0],
    [14.78, 'whip', 0.68, 0],
    [15.81, 'lens', 0.87, 0],
    [16.56, 'pad', 0.67, 0],
    [17.38, 'step', 0.69, -0.35],
    [17.63, 'step', 0.82, -0.19],
    [17.88, 'step', 0.89, 0],
    [18.13, 'step', 0.94, 0.15],
    [18.32, 'stamp', 0.8, 0],
    [18.48, 'skid', 0.73, 0],
    [18.92, 'fall', 1, 0.16],
    [19.95, 'swish', 0.58, 0],
    [20.53, 'step', 0.89, -0.08],
    [20.71, 'step', 0.85, 0.09],
    [20.89, 'step', 0.73, 0.27],
    [21.07, 'step', 0.61, 0.43],
    [21.25, 'step', 0.47, 0.59],
    [21.43, 'step', 0.32, 0.73],
];
const entrances = [
    [
        [0.62, 'glint', 0.68, 0],
        [1.52, 'step', 0.78, 0.3],
        [1.94, 'whip', 0.92, 0.17],
        [2.67, 'land', 0.87, 0.34],
        [2.76, 'skid', 0.44, 0.2],
        [3.98, 'glint', 0.84, 0],
    ],
    [
        [0.28, 'step', 0.75, 0],
        [0.65, 'step', 0.84, 0],
        [0.92, 'swish', 1, 0.17],
        [1.32, 'step', 0.8, 0.29],
        [1.48, 'whip', 0.87, 0.15],
        [1.88, 'step', 0.78, 0.3],
        [2.04, 'whip', 0.99, 0.12],
        [2.45, 'skid', 0.9, 0.32],
        [2.63, 'swish', 0.75, 0.26],
        [2.89, 'swish', 0.66, 0.39],
        [3.15, 'swish', 0.51, 0.24],
        [3.62, 'land', 0.73, 0.32],
    ],
    [
        [1.09, 'step', 1, 0.35],
        [1.61, 'land', 0.78, 0.51],
        [2.04, 'jump', 0.95, 0.49],
        [2.3, 'whip', 0.95, 0.16],
        [2.43, 'bagHeavy', 1, -0.13],
        [2.56, 'whip', 0.83, -0.62],
        [3.24, 'land', 0.96, 0.3],
        [3.86, 'fall', 0.47, -0.76],
    ],
    [
        [0.19, 'swish', 0.54, 0],
        [1.15, 'swish', 0.71, -0.38],
        [1.26, 'swish', 0.71, 0.38],
        [1.85, 'swish', 0.67, -0.38],
        [1.96, 'swish', 0.67, 0.38],
        [2.49, 'step', 0.92, -0.38],
        [2.6, 'step', 0.92, 0.38],
        [2.78, 'whip', 1, -0.08],
        [3.38, 'land', 0.88, 0.24],
    ],
];
const draw = [
    [0.23, 'swish', 0.85, 0],
    [1.76, 'swish', 0.52, 0],
    [2, 'ceramic', 0.95, 0],
];
const camera = [
    [0.86, 'roll', 0.41, -0.47],
    [1.15, 'lens', 0.81, -0.26],
    [1.67, 'static', 0.58, 0],
];
const win = [
    [0.27, 'swish', 0.82, -0.31],
    ...camera,
    [2.25, 'lens', 0.86, 0],
    [2.73, 'glint', 1, 0],
    [3.08, 'swish', 0.89, 0],
];
const loss = [[0.27, 'swish', 0.66, 0.31], ...camera, [2.2, 'swish', 0.76, 0], [2.35, 'pad', 0.56, 0]];

const applause = [3.14, 3.47, 3.8, 4.13].map((t) => [t, 'clap', 0.68, -0.31]);
const classrooms = [
    [
        [0.93, 'step', 0.48, 0.69],
        [1.17, 'step', 0.62, 0.6],
        [1.39, 'step', 0.8, 0.47],
        [1.63, 'step', 0.91, 0.34],
        [2.41, 'swish', 0.62, -0.32],
        [2.94, 'swish', 0.47, 0.27],
        [3.67, 'swish', 0.75, -0.54],
    ],
    [
        [0.92, 'patter', 0.55, 0.66],
        [1.24, 'patter', 0.71, 0.48],
        [1.59, 'patter', 0.85, 0.31],
        [1.92, 'patter', 0.65, 0.25],
        [2.36, 'land', 0.57, -0.56],
        [2.75, 'land', 0.68, -0.56],
        ...applause,
    ],
    [
        [0.53, 'roll', 0.72, 0.21],
        [1.03, 'roll', 0.87, -0.1],
        [1.56, 'roll', 0.81, -0.45],
        [1.97, 'patter', 0.57, 0.7],
        [2.26, 'patter', 0.74, 0.55],
        [2.56, 'patter', 0.86, 0.39],
        [2.85, 'patter', 0.75, 0.24],
        ...applause,
    ],
];
const finale = [
    ...lesson,
    [1.68, 'patter', 0.46, 0.58],
    [2.04, 'patter', 0.64, 0.45],
    [2.38, 'patter', 0.73, 0.25],
    [2.75, 'patter', 0.85, 0.44],
    [3.11, 'patter', 0.75, 0.58],
    [3.46, 'patter', 0.53, 0.45],
    [3.87, 'swish', 0.76, 0.28],
    [4.43, 'swish', 0.71, 0.16],
    [4.98, 'whip', 0.92, -0.39],
    [5.09, 'whip', 0.98, 0.14],
    [5.16, 'whip', 0.76, 0.4],
    // Pair the back and front rows into a right-to-left wave, leaving
    // a small gap before the much heavier impact of the coach.
    ...Array.from({ length: 5 }, (_, i) => [
        [5.84 + 0.251 * i, 'tumble', 0.73, 0.58 - i * 0.2],
        [6.04 + 0.251 * i, 'tumble', 0.94, 0.58 - i * 0.2],
    ]).flat(),
    [7.35, 'skid', 0.88, -0.48],
    [7.73, 'fall', 1, -0.53],
    [9.22, 'skid', 0.43, 0],
    [10.15, 'lens', 0.64, 0],
];

export function filmCues({ kind, stage, winner, before, after }) {
    if (kind === 'opening') return opening;
    if (kind === 'entrance') return entrances[stage];
    if (kind === 'ending') return finale;
    if (winner === 'draw') return draw;
    if (winner !== 'player') return loss;
    if (!(after > before)) return win;
    const home = stage === 3 ? finale : classrooms[stage];
    return win.concat(home.map(([t, ...cue]) => [WIN_DURATION + t, ...cue]));
}
