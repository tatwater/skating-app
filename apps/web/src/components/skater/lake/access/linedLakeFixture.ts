import { type LaunchToName, launchNames, type PlacesToNameBy } from '@skating/core';

/**
 * A lake lined with docks: forty-nine places to get on round Bow Lake, coarsely, as the map data has them, and
 * seven with a name. Most are a few hundred meters from the next with nothing between, which is where a name
 * is hardest to find.
 */

/** Its shore, as lng, lat, lng, lat. */
const SHORE = [
  -71.19971, 43.24351, -71.19934, 43.24233, -71.19467, 43.2394, -71.19488, 43.23888, -71.19447,
  43.23838, -71.19267, 43.23802, -71.19036, 43.23842, -71.18881, 43.23798, -71.18518, 43.24055,
  -71.18074, 43.24152, -71.18014, 43.24249, -71.17566, 43.24461, -71.16799, 43.24216, -71.16746,
  43.24123, -71.16639, 43.24084, -71.1668, 43.24064, -71.1651, 43.23877, -71.16394, 43.23808,
  -71.16421, 43.23789, -71.16257, 43.23722, -71.16038, 43.23919, -71.16035, 43.23951, -71.16093,
  43.23952, -71.16056, 43.24011, -71.16116, 43.24045, -71.15958, 43.24136, -71.15914, 43.24105,
  -71.15952, 43.24052, -71.15892, 43.24031, -71.15806, 43.24063, -71.15826, 43.24021, -71.15789,
  43.24013, -71.15449, 43.24084, -71.15432, 43.24121, -71.15223, 43.24141, -71.15343, 43.24263,
  -71.15356, 43.24207, -71.15503, 43.2421, -71.15581, 43.24269, -71.156, 43.24374, -71.1569,
  43.24373, -71.15951, 43.24511, -71.16011, 43.24488, -71.15979, 43.24531, -71.16319, 43.24654,
  -71.16372, 43.24831, -71.1654, 43.24917, -71.1668, 43.25191, -71.16868, 43.25318, -71.17309,
  43.25483, -71.17516, 43.25648, -71.17586, 43.25608, -71.17629, 43.2566, -71.17798, 43.25656,
  -71.17806, 43.2581, -71.17892, 43.25903, -71.18064, 43.25936, -71.18153, 43.25809, -71.18331,
  43.25794, -71.18229, 43.25766, -71.18239, 43.25731, -71.18314, 43.25703, -71.18408, 43.2576,
  -71.18635, 43.25606, -71.18771, 43.25598, -71.18826, 43.25718, -71.18784, 43.25792, -71.18837,
  43.25848, -71.19246, 43.25819, -71.19362, 43.25916, -71.19299, 43.25911, -71.19314, 43.25943,
  -71.19436, 43.25951, -71.19646, 43.26051, -71.19737, 43.26042, -71.19609, 43.26, -71.19724,
  43.25947, -71.19673, 43.25916, -71.19773, 43.25858, -71.19726, 43.25854, -71.19766, 43.25825,
  -71.19727, 43.25829, -71.19735, 43.25751, -71.19776, 43.25744, -71.19831, 43.25806, -71.19781,
  43.25835, -71.19875, 43.25829, -71.1979, 43.25767, -71.19823, 43.25743, -71.19735, 43.25732,
  -71.19715, 43.25594, -71.19639, 43.25577, -71.19537, 43.25312, -71.19476, 43.25266, -71.19488,
  43.25199, -71.1945, 43.25179, -71.19511, 43.2505, -71.19679, 43.25063, -71.19813, 43.24991,
  -71.1969, 43.24761, -71.19631, 43.2473, -71.19648, 43.24581, -71.19707, 43.24531, -71.19777,
  43.24548, -71.19792, 43.24483, -71.19742, 43.24464, -71.19796, 43.24364, -71.19846, 43.24333,
];

export const LINED_LAKE_RING: readonly [number, number][] = Array.from(
  { length: SHORE.length / 2 },
  (_, i) => [SHORE[i * 2] as number, SHORE[i * 2 + 1] as number],
);

/** Each launch: lat, lng, and whose town it's in, or its own name. */
const LAUNCHES: readonly [number, number, string, string?][] = [
  [43.24069, -71.15543, 'Strafford', 'Bow Lake Public Boat Ramp'],
  [43.25523, -71.19608, 'Strafford'],
  [43.25414, -71.19381, 'Strafford', 'Kooakee Island Boat Launch - Beach'],
  [43.25799, -71.19323, 'Strafford', 'Kooakee Island Boat Launch - Cove'],
  [43.24123, -71.15272, 'Strafford', 'Town Dock'],
  [43.25501, -71.19203, 'Strafford'],
  [43.25614, -71.19038, 'Strafford'],
  [43.25753, -71.19049, 'Strafford'],
  [43.25908, -71.19478, 'Strafford'],
  [43.25801, -71.18802, 'Strafford'],
  [43.24262, -71.1535, 'Strafford'],
  [43.24025, -71.15722, 'Strafford'],
  [43.24038, -71.15911, 'Strafford'],
  [43.24387, -71.15701, 'Strafford'],
  [43.24471, -71.15892, 'Strafford'],
  [43.24404, -71.16382, 'Strafford'],
  [43.23963, -71.16088, 'Strafford'],
  [43.2373, -71.16233, 'Strafford'],
  [43.23805, -71.1642, 'Strafford'],
  [43.23947, -71.1656, 'Strafford'],
  [43.24064, -71.16662, 'Strafford'],
  [43.24385, -71.16593, 'Strafford'],
  [43.24211, -71.16583, 'Strafford'],
  [43.2419, -71.16784, 'Strafford'],
  [43.24262, -71.16971, 'Strafford'],
  [43.24349, -71.17158, 'Strafford'],
  [43.24403, -71.17364, 'Strafford'],
  [43.24449, -71.17543, 'Strafford'],
  [43.24391, -71.17745, 'Strafford'],
  [43.24301, -71.17896, 'Strafford'],
  [43.2416, -71.1807, 'Strafford'],
  [43.24082, -71.18301, 'Strafford'],
  [43.24056, -71.18509, 'Strafford'],
  [43.23807, -71.19221, 'Northwood'],
  [43.23834, -71.19431, 'Northwood', "Bennett's Bridge Beach"],
  [43.23968, -71.19522, 'Northwood'],
  [43.24063, -71.19658, 'Northwood'],
  [43.24251, -71.19947, 'Northwood', 'Mary Waldron Beach'],
  [43.24364, -71.19796, 'Northwood'],
  [43.24533, -71.19782, 'Strafford'],
  [43.24677, -71.19654, 'Strafford'],
  [43.25019, -71.19776, 'Strafford'],
  [43.25048, -71.19573, 'Strafford'],
  [43.25214, -71.19487, 'Strafford'],
  [43.25661, -71.19737, 'Strafford'],
  [43.25695, -71.1849, 'Strafford'],
  [43.25687, -71.1806, 'Strafford'],
  [43.2576, -71.18248, 'Strafford'],
  [43.25924, -71.18032, 'Strafford'],
];

export const LINED_LAKE_LAUNCHES: readonly LaunchToName[] = LAUNCHES.map(
  ([lat, lng, town, name], i) => ({
    id: `d${i}`,
    coord: { lat, lng },
    town,
    ...(name ? { name } : {}),
  }),
);

const PLACES: readonly [number, number, string, PlacesToNameBy['landmarks'][number]['kind']][] = [
  [43.24181, -71.16232, 'Rye Island', 'island'],
  [43.24372, -71.16483, 'Pine Island', 'island'],
  [43.24221, -71.19275, 'Bennett Island', 'island'],
  [43.24478, -71.16817, 'Beech Island', 'island'],
  [43.24764, -71.17073, 'Long Island', 'island'],
  [43.24308, -71.15756, 'York Island', 'island'],
  [43.24777, -71.17308, 'Loon Island', 'island'],
  [43.24622, -71.17119, 'Lid Island', 'island'],
  [43.24458, -71.1707, 'Popcorn Island', 'island'],
  [43.24299, -71.1672, 'Inisfree Island', 'island'],
  [43.24234, -71.16633, 'MacVanes Island', 'island'],
  [43.24075, -71.16176, 'Treasure Island', 'island'],
  [43.24222, -71.16129, 'Blueberry Island', 'island'],
  [43.25514, -71.18579, 'Brown Island', 'island'],
  [43.25469, -71.18829, 'Little Kooaukee Island', 'island'],
  [43.25652, -71.18075, 'Caswell Island', 'island'],
  [43.25652, -71.19346, 'Kooaukee Island', 'island'],
  [43.23829, -71.19434, "Bennett's Bridge Beach", 'beach'],
  [43.24249, -71.19952, 'Mary Waldron Beach', 'beach'],
  [43.24182, -71.15255, 'Bow Lake Dam', 'dam'],
  [43.24147, -71.15062, 'Bow Lake Village', 'settlement'],
  [43.24181, -71.15264, 'Isinglass River', 'waterway'],
  [43.23862, -71.19466, 'Sherburne Brook', 'waterway'],
];

/** What each is called, by core's rule, as the server asks it. */
export const LINED_LAKE_NAMES = launchNames(LINED_LAKE_LAUNCHES, {
  landmarks: PLACES.map(([lat, lng, name, kind]) => ({ name, kind, point: { lat, lng } })),
  interiorPoint: { lat: 43.24741, lng: -71.17988 },
  towns: ['Strafford', 'Northwood'],
});
