// The ten race circuits as lists of junctions (map metres, driving order), the easiest first; build_tracks.mjs finds the
// way between them and works out the rest.
//   TRACKS: [{ id, rev (raise it when the lap or the number of laps changes: the times driven before no longer count), via: [[x, z, along?], ...]
//     (along: true – a spot on a street, to say which way round a circle), start: [x, z] (the start line, on the way),
//     weave: [over (m of straight for one chicane), n (its barriers), speed (km/h, what the Cybertruck holds through it)],
//     free?: [[x, z, r], ...] (no chicane within r m of these), open?: [[x, z], ...] (side streets left open), kind?: [[x, z, kind], ...]
//     (what bars the side street there, instead of the tool's pick) }]
//   The names and the stories are in src/game/races/tracks.js, in the same order.
// Cherkasy's streets are straight, so the laps leave the avenues for the blocks behind them wherever a way round was found:
// the ones here were picked from a search over every closed way in each district (many turns, left and right by turns, no lane
// too narrow, no two legs side by side), then driven.
export const TRACKS = [
  // Володимира Великого up, Богдана Хмельницького, Героїв Дніпра down, past the circle, Захисників Азовсталі
  { id: 'mytnytsia', rev: 2, via: [[350, 2018], [230, 1325], [669, 1365], [625, 1772], [597, 1822], [555, 1859], [367, 2023]], start: [300, 1800], weave: [360, 2, 115], free: [[270, 1700, 150], [600, 1810, 110]] },
  // Козацька by the river, Припортова, round the blocks of Нижня Горова and back, Захисників Азовсталі, the circle, Героїв Дніпра
  { id: 'port', rev: 2, via: [[1092, 2891], [842, 3033], [359, 2049], [367, 2023], [590, 1825], [635, 1900]], start: [1330, 2610], weave: [440, 2, 110] },
  // проспект Перемоги between two circles, Сумгаїтська, Лазаренка, Героїв Майдану, Тараскова, Руставі
  { id: 'pzr', rev: 2, via: [[-3910, -1753], [-3933, -1700, true], [-3827, -1674], [-3099, -1710], [-3099, -1718], [-3104, -2118], [-3301, -2152], [-3307, -2788], [-3846, -2808], [-3932, -2790, true], [-3918, -2745]], start: [-3300, -1707], weave: [380, 3, 100] },
  // Сагайдачного with a loop through Лобановського, Симиренківська, Нарбутівська, Подолинського, Чигиринська, Петра Дорошенка
  { id: 'd', rev: 2, via: [[-1353, 4697], [-1547, 4696], [-958, 4709], [-566, 4708]], start: [-1352, 4400], weave: [300, 2, 95], free: [[-1364, 4866, 50]] },
  // проспект Хіміків, round the park, Кішки, Мазепи, the lanes of Атамановського, Залізняка, Чиковані, Пастерівська
  { id: 'khim', rev: 2, via: [[-3444, 1670], [-3798, 2420], [-3447, 2042], [-2679, 1637], [-2752, 1208]], start: [-3804, 1850], weave: [360, 3, 88] },
  // both sides of the boulevard's alley, Гоголя, Небесної Сотні, Верхня Горова, Хрещатик
  { id: 'bulvar', rev: 2, via: [[188, 194], [-44, 195], [-44, 59], [-282, 477], [-46, 1040]], start: [-66, 330], weave: [380, 2, 85] },
  // Дахнівська, the loop of its overpass, Сумгаїтська along the forest, Лісова Просіка, the blocks between Надпільна and Гоголя, Курортна
  { id: 'sosnivka', rev: 2, via: [[-48, -2593], [42, -3573], [-32, -3641], [-507, -3343], [-566, -3206], [-618, -3066], [-512, -2466], [-723, -2455], [-721, -2209], [-295, -2213], [-296, -2476], [-298, -2649], [-215, -2654], [-212, -2481], [-55, -2492]], start: [-52, -2900], weave: [400, 3, 90] },
  // the narrow grid of Казбет
  { id: 'kazbet', rev: 2, via: [[-510, -2211], [-719, -2002], [-974, -1732], [-714, -1172], [-406, -1460], [-396, -1739], [-293, -2007], [-34, -2009]], start: [-509, -1330], weave: [300, 2, 72] },
  // Одеська down along the railway, Сумгаїтська and the blocks beside it, over the bridge and under it, Генерала Момота
  { id: 'lunacharka', rev: 2, via: [[-1200, -2427], [-995, -2439], [-1064, -2794], [-911, -2957], [-618, -3065], [-728, -3281], [-664, -3277], [-760, -3197], [-801, -3271], [-826, -3287], [-929, -3129], [-1173, -2906], [-1381, -1735], [-1233, -2199], [-1193, -2201]], start: [-1383, -2050], weave: [340, 3, 82] },
  // up and down the hill of the old town, twice
  { id: 'uzvozy', rev: 2, via: [[186, -642], [492, -610], [803, 142], [428, 501], [440, 88]], start: [700, -90], weave: [330, 3, 75] },
];
