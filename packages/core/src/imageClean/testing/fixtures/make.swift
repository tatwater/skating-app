// Writes the real-encoder fixtures of this folder with Apple's ImageIO (see README.md):
//   swiftc -O make.swift -o /tmp/make-fixtures && /tmp/make-fixtures . [name prefix]
// A 128 x 96 Display P3 picture: a gradient, a yellow bar pointing up (so a turn shows), and a
// little noise (so it compresses like a photo, not a diagram). Each file carries GPS, EXIF, TIFF,
// IPTC and XMP values, all spelled PLANTED-…, and an embedded thumbnail.
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let outDir = CommandLine.arguments[1]
let w = 128, h = 96
let cs = CGColorSpace(name: CGColorSpace.displayP3)!
let ctx = CGContext(
  data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: cs,
  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
for y in stride(from: 0, to: h, by: 8) {
  ctx.setFillColor(
    CGColor(red: CGFloat(y) / CGFloat(h), green: 0.3, blue: 1 - CGFloat(y) / CGFloat(h), alpha: 1))
  ctx.fill(CGRect(x: 0, y: y, width: w, height: 8))
}
ctx.setFillColor(CGColor(red: 1, green: 1, blue: 0, alpha: 1))
ctx.fill(CGRect(x: w / 2 - w / 10, y: 0, width: w / 5, height: h * 2 / 3))
let px = ctx.data!.assumingMemoryBound(to: UInt8.self)
var seed: UInt32 = 12345
for i in 0..<(ctx.bytesPerRow * h) where i % 4 != 3 {
  seed = seed &* 1_664_525 &+ 1_013_904_223
  px[i] = px[i] &+ UInt8(truncatingIfNeeded: seed >> 29)
}
let img = ctx.makeImage()!

let gps: [CFString: Any] = [
  kCGImagePropertyGPSLatitude: 44.98765, kCGImagePropertyGPSLatitudeRef: "N",
  kCGImagePropertyGPSLongitude: 93.26543, kCGImagePropertyGPSLongitudeRef: "W",
  kCGImagePropertyGPSAltitude: 256.5, kCGImagePropertyGPSDateStamp: "2026:12:14",
  kCGImagePropertyGPSTimeStamp: "15:08:07",
]
let exif: [CFString: Any] = [
  kCGImagePropertyExifUserComment: "PLANTED-EXIF-COMMENT", kCGImagePropertyExifLensModel: "PLANTED-LENS",
  // When it was taken (`exifFacts.ts` reads the original and its offset), and a digitized time a
  // second later, so a test can tell which was read.
  kCGImagePropertyExifDateTimeOriginal: "2026:12:14 09:08:07",
  kCGImagePropertyExifOffsetTimeOriginal: "-06:00",
  kCGImagePropertyExifDateTimeDigitized: "2026:12:14 09:08:08",
  kCGImagePropertyExifOffsetTimeDigitized: "-06:00",
]
let tiff: [CFString: Any] = [
  kCGImagePropertyTIFFMake: "PLANTED-MAKE", kCGImagePropertyTIFFModel: "PLANTED-MODEL",
  kCGImagePropertyTIFFArtist: "PLANTED-ARTIST",
  // A modification time, which is never read as when the photo was taken.
  kCGImagePropertyTIFFDateTime: "2027:01:02 03:04:05",
]
let iptc: [CFString: Any] = [
  kCGImagePropertyIPTCCity: "PLANTED-CITY", kCGImagePropertyIPTCCaptionAbstract: "PLANTED-CAPTION",
]

/// XMP of its own, beside what ImageIO derives from the dictionaries above.
func xmp() -> CGImageMetadata {
  let m = CGImageMetadataCreateMutable()
  CGImageMetadataSetValueWithPath(m, nil, "xmp:Label" as CFString, "PLANTED-XMP-LABEL" as CFString)
  CGImageMetadataSetValueWithPath(m, nil, "photoshop:City" as CFString, "PLANTED-XMP-CITY" as CFString)
  return m
}

let files: [(String, UTType, Int, Bool)] = [
  ("jpeg-baseline-o1.jpg", .jpeg, 1, false),
  ("jpeg-progressive-o6.jpg", .jpeg, 6, true),
  ("png-o6.png", .png, 6, false),
  ("heic-o1.heic", .heic, 1, false),
  ("heic-o6.heic", .heic, 6, false),
]
// Every other orientation as a HEIC, to pin how `irot` and `imir` read (`heif.ts`).
let orientations: [(String, UTType, Int, Bool)] = [2, 3, 4, 5, 7, 8].map {
  ("heic-o\($0).heic", .heic, $0, false)
}
let only = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : nil
for (name, type, orientation, progressive) in files + orientations
where only == nil || name.hasPrefix(only!) {
  let url = URL(fileURLWithPath: "\(outDir)/\(name)")
  let dest = CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil)!
  var props: [CFString: Any] = [
    kCGImagePropertyGPSDictionary: gps, kCGImagePropertyExifDictionary: exif,
    kCGImagePropertyTIFFDictionary: tiff, kCGImagePropertyIPTCDictionary: iptc,
    kCGImagePropertyOrientation: orientation,
    kCGImageDestinationEmbedThumbnail: true,
    kCGImageDestinationLossyCompressionQuality: 0.85,
  ]
  if progressive {
    props[kCGImagePropertyJFIFDictionary] = [kCGImagePropertyJFIFIsProgressive: true]
  }
  CGImageDestinationAddImageAndMetadata(dest, img, xmp(), props as CFDictionary)
  if !CGImageDestinationFinalize(dest) { print("failed: \(name)") }
}
print("ok")
