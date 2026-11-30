// Finds where the subject sits across a clip with Apple Vision (macOS only).
//   swift track.swift <clip> <start> <end> <face|saliency> [step]
// Prints JSON: [{"t": seconds, "x": centre 0..1, "y": centre 0..1, "w": width 0..1}] (null x when nothing found).
import AVFoundation
import Foundation
import Vision

let a = CommandLine.arguments
guard a.count >= 5, let start = Double(a[2]), let end = Double(a[3]) else {
  FileHandle.standardError.write("usage: track.swift <clip> <start> <end> <face|saliency> [step]\n".data(using: .utf8)!)
  exit(2)
}
let mode = a[4]
let step = a.count > 5 ? Double(a[5]) ?? 0.5 : 0.5
let asset = AVURLAsset(url: URL(fileURLWithPath: a[1]))
let gen = AVAssetImageGenerator(asset: asset)
gen.appliesPreferredTrackTransform = true
gen.requestedTimeToleranceBefore = CMTime(value: 1, timescale: 25)
gen.requestedTimeToleranceAfter = CMTime(value: 1, timescale: 25)
gen.maximumSize = CGSize(width: 1280, height: 1280)

var out: [String] = []
var t = start
while t <= end + 1e-6 {
  var x: Double? = nil, y: Double? = nil, w: Double? = nil
  if let img = try? gen.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil) {
    let handler = VNImageRequestHandler(cgImage: img, options: [:])
    if mode == "face" {
      let req = VNDetectFaceRectanglesRequest()
      try? handler.perform([req])
      // Biggest face wins (the presenter, not a face on a poster behind them).
      if let f = (req.results ?? []).max(by: { $0.boundingBox.width * $0.boundingBox.height < $1.boundingBox.width * $1.boundingBox.height }) {
        x = Double(f.boundingBox.midX); y = 1 - Double(f.boundingBox.midY); w = Double(f.boundingBox.width)
      }
    } else {
      let req = VNGenerateAttentionBasedSaliencyImageRequest()
      try? handler.perform([req])
      if let obs = req.results?.first as? VNSaliencyImageObservation, let objs = obs.salientObjects, !objs.isEmpty {
        let u = objs.map { $0.boundingBox }.reduce(objs[0].boundingBox) { $0.union($1) }
        x = Double(u.midX); y = 1 - Double(u.midY); w = Double(u.width)
      }
    }
  }
  let f = { (v: Double?) in v.map { String(format: "%.4f", $0) } ?? "null" }
  out.append("{\"t\":\(String(format: "%.3f", t)),\"x\":\(f(x)),\"y\":\(f(y)),\"w\":\(f(w))}")
  t += step
}
print("[" + out.joined(separator: ",") + "]")
