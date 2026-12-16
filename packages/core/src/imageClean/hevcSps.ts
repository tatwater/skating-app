/**
 * **An HEVC sequence parameter set read for the picture's size, and for the color its VUI names**
 * (B06-6): the coded width and height and the conformance window, the part of the coded picture a
 * decoder outputs (H.265 7.3.2.2). A HEIC's `ispe` says how large its picture is, and a viewer
 * draws that much of the decoded picture from its top left: an `ispe` smaller than the coded
 * picture would leave the rest in the file, unseen. So the HEIC cleaner and its verifier hold every kept picture's `ispe` to the
 * size read here, and its window to under {@link MAX_CROP_HIDDEN} pixels an axis (`heif.ts`).
 *
 * {@link spsPicture} stops after `conf_win_bottom_offset`, so it never reaches a field whose size
 * another parameter set chooses; {@link spsColor} reads on to the VUI, but only where `heif.ts`
 * drops a profile. Both allocate nothing: the emulation-prevention bytes (`00 00 03`, H.265
 * 7.4.2) are skipped as it reads, not removed into a copy. It finds them as the spec does
 * (7.3.1.1), counting zeros from the first byte after the two-byte header; libheif and ImageIO
 * strip them over the whole unit, header and all. The two agree on every unit `heif.ts` lets
 * through (`checkParameterSet`): its temporal id is 0, so the header's second byte is `01` and the
 * run of zeros entering the payload is none in both; and it is escaped as the spec says, so no
 * decoder meets a pattern (`00 00 00`–`02`, `00 00 03` before a byte past 3, a final `00`) it might
 * read its own way. A property test strips random units both ways and compares (`hevcSps.test.ts`).
 * Each Exp-Golomb number has at most 31 leading zeros (every field either reads fits 32 bits),
 * every other field is a fixed number of bits, and there are at most 6 sub-layers' profiles to
 * skip: {@link spsPicture} reads 1,202 bits at most (151 bytes of payload), however long the unit.
 * {@link spsColor}'s counts are each held to the spec's range, so it too reads a bounded number of
 * bits, and never past the unit. Anything either can't read — a unit that ends first, a number past
 * 32 bits, a field out of its range, a window that leaves no picture — is `Malformed`, never a
 * guess. The unit's length is charged to the work account.
 */

import { croppedContent, malformed, meter, spend } from './bytes';

/**
 * **The most of its picture a HEIC's crop (`clap`) or an SPS's conformance window may hide on each
 * axis: under 64 pixels.** An encoder codes whole blocks of up to 64 pixels and crops the padding
 * away; a crop that hides more hides picture a viewer never shows, which could be anything, so the
 * file is refused (`croppedContent`) rather than kept with it.
 */
export const MAX_CROP_HIDDEN = 64;

/**
 * The picture an SPS describes: the decoder's output size, what its window hides per axis, and its
 * chroma format (`chroma_format_idc`, and whether 4:4:4's planes are coded apart).
 */
export type SpsPicture = {
  width: number;
  height: number;
  hiddenX: number;
  hiddenY: number;
  chroma: number;
  separate: boolean;
};

/** The bits of a NAL unit's payload, its emulation-prevention bytes skipped, read in order. */
class Bits {
  private readonly b: Uint8Array;
  private at: number;
  private byte = 0;
  private left = 0;
  private zeros = 0;

  constructor(b: Uint8Array, from: number) {
    this.b = b;
    this.at = from;
  }

  private load(): void {
    if (this.at >= this.b.length) malformed('an SPS cut short');
    let v = this.b[this.at++] as number;
    if (this.zeros >= 2 && v === 3) {
      // An emulation-prevention byte: not part of the payload.
      if (this.at >= this.b.length) malformed('an SPS cut short');
      v = this.b[this.at++] as number;
      this.zeros = 0;
    }
    this.zeros = v === 0 ? this.zeros + 1 : 0;
    this.byte = v;
    this.left = 8;
    meter.spsBytes++;
  }

  /** `n` bits (at most 32) as an unsigned number. */
  u(n: number): number {
    let v = 0;
    for (let k = 0; k < n; k++) {
      if (this.left === 0) this.load();
      this.left--;
      v = v * 2 + ((this.byte >> this.left) & 1);
    }
    return v;
  }

  /** An unsigned Exp-Golomb number (H.265 9.2), at most 2^32 - 2. */
  ue(): number {
    let zeros = 0;
    while (this.u(1) === 0) {
      if (++zeros > 31) malformed('an SPS number past 32 bits');
    }
    return 2 ** zeros - 1 + this.u(zeros);
  }
}

/** A field's value, refused past `max`. */
function upTo(value: number, max: number): number {
  if (value > max) malformed('an SPS field out of its range');
  return value;
}

/** `profile_tier_level(1, maxSubLayersMinus1)` (H.265 7.3.3), read past. */
function skipProfileTierLevel(r: Bits, maxSubLayersMinus1: number): void {
  // The general profile (88 bits) and level (8).
  r.u(32);
  r.u(32);
  r.u(32);
  let profiles = 0;
  let levels = 0;
  for (let i = 0; i < maxSubLayersMinus1; i++) {
    profiles = profiles * 2 + r.u(1);
    levels = levels * 2 + r.u(1);
  }
  if (maxSubLayersMinus1 > 0) for (let i = maxSubLayersMinus1; i < 8; i++) r.u(2);
  for (let i = maxSubLayersMinus1 - 1; i >= 0; i--) {
    if ((profiles >> i) & 1) {
      r.u(32);
      r.u(32);
      r.u(24);
    }
    if ((levels >> i) & 1) r.u(8);
  }
}

/**
 * **The picture an SPS unit describes** (`nal` with its two-byte header): the coded size less the
 * conformance window, and what the window hides on each axis, in luma samples.
 */
export function spsPicture(nal: Uint8Array): SpsPicture {
  if (nal.length < 3 || (nal[0] as number) >> 1 !== 33) malformed('not an SPS');
  spend(nal.length);
  const r = new Bits(nal, 2);
  r.u(4); // sps_video_parameter_set_id
  const maxSubLayersMinus1 = upTo(r.u(3), 6);
  r.u(1); // sps_temporal_id_nesting_flag
  skipProfileTierLevel(r, maxSubLayersMinus1);
  upTo(r.ue(), 15); // sps_seq_parameter_set_id
  const chroma = upTo(r.ue(), 3);
  const separate = chroma === 3 ? r.u(1) === 1 : false;
  const width = r.ue();
  const height = r.ue();
  if (width === 0 || height === 0) malformed('an SPS of no picture');
  let window = [0, 0, 0, 0];
  if (r.u(1) === 1) window = [r.ue(), r.ue(), r.ue(), r.ue()];
  // The window's units are chroma samples: two luma samples an axis where chroma is subsampled.
  const arrayType = separate ? 0 : chroma;
  const subX = arrayType === 1 || arrayType === 2 ? 2 : 1;
  const subY = arrayType === 1 ? 2 : 1;
  const [left, right, top, bottom] = window as [number, number, number, number];
  const hiddenX = subX * (left + right);
  const hiddenY = subY * (top + bottom);
  if (hiddenX >= width || hiddenY >= height) malformed('an SPS window of no picture');
  return { width: width - hiddenX, height: height - hiddenY, hiddenX, hiddenY, chroma, separate };
}

/** The most short-term reference picture sets an SPS may hold (H.265 7.4.3.2.1). */
const MAX_SHORT_TERM_SETS = 64;
/** The most pictures one set may name on either side. */
const MAX_SET_PICTURES = 16;
/** The most long-term reference pictures an SPS may list. */
const MAX_LONG_TERM = 32;

/** `scaling_list_data()` (H.265 7.3.4), read past: 20 lists of at most 64 coefficients. */
function skipScalingLists(r: Bits): void {
  for (let size = 0; size < 4; size++) {
    for (let matrix = 0; matrix < 6; matrix += size === 3 ? 3 : 1) {
      if (r.u(1) === 0)
        r.ue(); // scaling_list_pred_matrix_id_delta
      else {
        const coefficients = Math.min(64, 1 << (4 + (size << 1)));
        if (size > 1) r.ue(); // scaling_list_dc_coef_minus8, signed: the same code length
        for (let k = 0; k < coefficients; k++) r.ue(); // scaling_list_delta_coef, signed
      }
    }
  }
}

/**
 * The `st_ref_pic_set`s (H.265 7.3.7), read past: whether the bits after them can be told apart. A
 * set predicted from the one before it reads a flag or two for each of that set's pictures, so each
 * set's pictures are kept, as H.265 derives them (7-61, 7-62): each flagged picture's order count
 * moved by the prediction's delta, and the delta's own. A flagged picture the delta moves to 0 H.265
 * leaves out of the set and FFmpeg counts in it (its `ff_hevc_decode_short_term_rps`), so the two
 * read a different number of flags for the next set, and every bit after differs: such a set
 * answers `false`, can't tell, and the SPS's color is then unsure (libde265 follows H.265). No real
 * file holds one: of 450 real SPSs, one predicts its sets (nine), and none moves a flagged picture
 * to 0.
 */
function skipShortTermSets(r: Bits, count: number): boolean {
  // The previous set's order counts, before (negative, nearest first) and after the picture.
  let before: number[] = [];
  let after: number[] = [];
  for (let i = 0; i < count; i++) {
    if (i > 0 && r.u(1) === 1) {
      const sign = r.u(1); // delta_rps_sign
      const delta = (sign === 1 ? -1 : 1) * (r.ue() + 1); // abs_delta_rps_minus1
      const flagged: boolean[] = [];
      for (let j = 0; j <= before.length + after.length; j++) {
        // used_by_curr_pic_flag, else use_delta_flag: either keeps the picture in the set.
        flagged.push(r.u(1) === 1 || r.u(1) === 1);
      }
      upTo(flagged.filter(Boolean).length, 2 * MAX_SET_PICTURES);
      // The flagged pictures, each moved by the delta, in the order they were named.
      const moved = (list: number[], from: number) =>
        list.map((poc) => poc + delta).filter((_, j) => flagged[from + j]);
      const fromBefore = moved(before, 0);
      const fromAfter = moved(after, before.length);
      if (fromBefore.includes(0) || fromAfter.includes(0)) return false;
      const own = flagged[before.length + after.length] ? [delta] : [];
      // 7-61: those below 0, nearest first; 7-62: those above it.
      before = [...[...fromAfter].reverse(), ...own, ...fromBefore].filter((poc) => poc < 0);
      after = [...[...fromBefore].reverse(), ...own, ...fromAfter].filter((poc) => poc > 0);
    } else {
      const negative = upTo(r.ue(), MAX_SET_PICTURES);
      const positive = upTo(r.ue(), MAX_SET_PICTURES);
      before = [];
      after = [];
      for (let k = 0; k < negative + positive; k++) {
        // delta_poc_s0_minus1 or delta_poc_s1_minus1, each from the one before.
        const step = r.ue() + 1;
        if (k < negative) before.push((before[k - 1] ?? 0) - step);
        else after.push((after[k - negative - 1] ?? 0) + step);
        r.u(1); // used_by_curr_pic_s0_flag or used_by_curr_pic_s1_flag
      }
    }
  }
  return true;
}

/**
 * **The color an SPS's VUI names** (H.265 E.2.1), or `null` when it names none: the color
 * primaries and transfer characteristics of its `colour_description`. ImageIO draws a HEIC with no
 * color box by them (probed: a VUI of BT.2020 and PQ draws 228/255 from one of BT.709 and sRGB), so
 * `heif.ts` reads them where dropping a profile would leave them drawn. Unlike {@link spsPicture},
 * it reads every field before the VUI — the scaling lists, the reference picture sets and the
 * long-term pictures, each held to its range — and is `Malformed` on any it can't read; `'unsure'`
 * where decoders read its reference picture sets apart, and so its VUI ({@link skipShortTermSets}).
 */
export function spsColor(
  nal: Uint8Array,
): { primaries: number; transfer: number } | null | 'unsure' {
  if (nal.length < 3 || (nal[0] as number) >> 1 !== 33) malformed('not an SPS');
  spend(nal.length);
  const r = new Bits(nal, 2);
  r.u(4); // sps_video_parameter_set_id
  const maxSubLayersMinus1 = upTo(r.u(3), 6);
  r.u(1); // sps_temporal_id_nesting_flag
  skipProfileTierLevel(r, maxSubLayersMinus1);
  r.ue(); // sps_seq_parameter_set_id
  if (upTo(r.ue(), 3) === 3) r.u(1); // chroma_format_idc, separate_colour_plane_flag
  r.ue(); // pic_width_in_luma_samples
  r.ue(); // pic_height_in_luma_samples
  if (r.u(1) === 1) for (let k = 0; k < 4; k++) r.ue(); // the conformance window
  r.ue(); // bit_depth_luma_minus8
  r.ue(); // bit_depth_chroma_minus8
  const pocBits = upTo(r.ue(), 12) + 4; // log2_max_pic_order_cnt_lsb_minus4
  const ordering = r.u(1); // sps_sub_layer_ordering_info_present_flag
  for (let i = ordering === 1 ? 0 : maxSubLayersMinus1; i <= maxSubLayersMinus1; i++) {
    r.ue(); // sps_max_dec_pic_buffering_minus1
    r.ue(); // sps_max_num_reorder_pics
    r.ue(); // sps_max_latency_increase_plus1
  }
  for (let k = 0; k < 6; k++) r.ue(); // the coding and transform block sizes and depths
  if (r.u(1) === 1 && r.u(1) === 1) skipScalingLists(r); // enabled, and data present
  r.u(1); // amp_enabled_flag
  r.u(1); // sample_adaptive_offset_enabled_flag
  if (r.u(1) === 1) {
    // pcm_enabled_flag: two sample bit depths, two block sizes, a loop-filter flag.
    r.u(8);
    r.ue();
    r.ue();
    r.u(1);
  }
  if (!skipShortTermSets(r, upTo(r.ue(), MAX_SHORT_TERM_SETS))) return 'unsure';
  if (r.u(1) === 1) {
    // long_term_ref_pics_present_flag: each picture's order count and a flag.
    const n = upTo(r.ue(), MAX_LONG_TERM);
    for (let k = 0; k < n; k++) {
      r.u(pocBits);
      r.u(1);
    }
  }
  r.u(1); // sps_temporal_mvp_enabled_flag
  r.u(1); // strong_intra_smoothing_enabled_flag
  if (r.u(1) === 0) return null; // vui_parameters_present_flag
  if (r.u(1) === 1 && r.u(8) === 255) r.u(32); // aspect_ratio_idc, and an extended sample ratio
  if (r.u(1) === 1) r.u(1); // overscan_info_present_flag, overscan_appropriate_flag
  if (r.u(1) === 0) return null; // video_signal_type_present_flag
  r.u(4); // video_format, video_full_range_flag
  if (r.u(1) === 0) return null; // colour_description_present_flag
  return { primaries: r.u(8), transfer: r.u(8) };
}

/**
 * A kept picture's size held to its SPS: its window hides under {@link MAX_CROP_HIDDEN} pixels on
 * each axis, and its `ispe` (`width` x `height`) is exactly what the decoder outputs. Either broken,
 * the file would keep picture no viewer shows: `croppedContent`.
 */
export function checkPicture(p: SpsPicture, width: number, height: number): void {
  if (p.hiddenX >= MAX_CROP_HIDDEN || p.hiddenY >= MAX_CROP_HIDDEN) {
    croppedContent('a conformance window that hides picture');
  }
  if (p.width !== width || p.height !== height) croppedContent('a size other than its picture');
}
