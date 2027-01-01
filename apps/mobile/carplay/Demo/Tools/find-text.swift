import AppKit
import Vision

// Where the words are on a picture, a line each: `x y words`, in its pixels, from its top left. How pictures.sh finds
// the car's icons, which nothing else gives it: CarPlay's screen takes only a finger.
let picture = CommandLine.arguments[1]
guard let image = NSImage(contentsOfFile: picture)?.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
  FileHandle.standardError.write(Data("no picture at \(picture)\n".utf8))
  exit(1)
}
let ask = VNRecognizeTextRequest()
ask.recognitionLevel = .accurate
ask.usesLanguageCorrection = false
try VNImageRequestHandler(cgImage: image).perform([ask])
for seen in ask.results ?? [] {
  guard let words = seen.topCandidates(1).first?.string else { continue }
  let box = seen.boundingBox
  print(Int(box.midX * Double(image.width)), Int((1 - box.midY) * Double(image.height)), words)
}
