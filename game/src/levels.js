// GHOSTLIGHT floors. 24x15 tiles of 40px = the 960x600 play field.
// Legend: # wall, . floor, c crate (low cover: hides a sneaking thief),
// L lamp (switchable light pool), P thief start, R relic, X exit.
// Guard patrols and cameras are listed per floor; angles are radians,
// 0 = east, positive turns clockwise (screen coordinates).

export const TILE = 40;
export const COLS = 24;
export const ROWS = 15;

export const FLOORS = [
  {
    name: 'Floor 1 — The Gallery',
    relic: 'the Sun Relic',
    coins: 5,
    map: [
      '########################',
      '#......#.......#...R...#',
      '#..cc..#..L....#..cc...#',
      '#......D.......D.......#',
      '#..L...#...cc..#...#...#',
      '###.####.......#####.###',
      '#..........L...........#',
      '#..cc....######....cc..#',
      '#........#....#........#',
      '#..L.....#....D....L...#',
      '#........#....#........#',
      '#####.########.#####.###',
      '#..........cc..........#',
      '#.P..................X.#',
      '########################',
    ],
    guards: [
      { patrol: [[8, 6], [15, 6], [15, 3], [8, 3]], pause: 1.6 },
      { patrol: [[20, 12], [12, 12], [12, 9], [20, 9]], pause: 1.4 },
    ],
    pivots: [{ hx: 5, hy: 8 }],
    cameras: [
      { x: 16, y: 1, base: Math.PI / 2, sweep: 0.9, speed: 0.55 },
    ],
  },
  {
    name: 'Floor 2 — The Vault Wing',
    relic: 'the Moon Relic',
    coins: 5,
    map: [
      '########################',
      '#....#.........#....R..#',
      '#.L..#..cc.....#..cc...#',
      '#....D.........#.......#',
      '#....#....##.#####.#####',
      '##.#####..##...........#',
      '#...........cc...L.....#',
      '#..cc....######....cc..#',
      '#........#....#........#',
      '#..L.....D....#...L....#',
      '#........#....#........#',
      '####.##########.####.###',
      '#..........cc..........#',
      '#.P..................X.#',
      '########################',
    ],
    guards: [
      { patrol: [[7, 2], [13, 2], [13, 6], [7, 6]], pause: 1.3 },
      { patrol: [[21, 6], [17, 6], [17, 9], [21, 9]], pause: 1.2 },
      { patrol: [[4, 12], [11, 12], [11, 9], [4, 9]], pause: 1.5 },
    ],
    pivots: [{ hx: 18, hy: 8 }],
    cameras: [
      { x: 12, y: 1, base: Math.PI / 2, sweep: 1.1, speed: 0.7 },
    ],
  },
  {
    name: 'Floor 3 — The Crown Room',
    relic: 'the Crown of Embers',
    coins: 6,
    map: [
      '########################',
      '#......#....R....#.....#',
      '#..cc..#..cc.cc..#..L..#',
      '#......D.........#.....#',
      '#..L...#....L....###.###',
      '###.########.#####.....#',
      '#..........#.......cc..#',
      '#..cc..L...D...L.......#',
      '#..........#.......cc..#',
      '#..L...#####.#####.#####',
      '#..........#...........#',
      '#####.######...cc...L..#',
      '#..........cc..........#',
      '#.P..................X.#',
      '########################',
    ],
    guards: [
      { patrol: [[10, 3], [14, 3], [14, 7], [10, 7]], pause: 1.1 },
      { patrol: [[3, 6], [3, 10], [8, 10], [8, 6]], pause: 1.2 },
      { patrol: [[20, 7], [16, 7], [16, 10], [20, 10]], pause: 1.0 },
      { patrol: [[18, 12], [9, 12], [9, 13], [18, 13]], pause: 1.3 },
    ],
    pivots: [{ hx: 18, hy: 6 }],
    cameras: [
      { x: 10, y: 1, base: Math.PI / 2, sweep: 1.0, speed: 0.8 },
      { x: 21, y: 5, base: Math.PI, sweep: 0.8, speed: 0.65 },
    ],
  },
];
