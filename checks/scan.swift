// Reads a drawn code as a camera would. Rows of 0 and 1 in, the text it holds out.
import CoreImage
import Foundation

let rows = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self).split(separator: "\n")
let pixels: [UInt8] = rows.joined().utf8.map { $0 == 49 ? 0 : 255 }
let image = CIImage(
    bitmapData: Data(pixels), bytesPerRow: rows[0].count, size: CGSize(width: rows[0].count, height: rows.count),
    format: .L8, colorSpace: CGColorSpaceCreateDeviceGray()
).samplingNearest().transformed(by: CGAffineTransform(scaleX: 8, y: 8))
let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil)
for case let code as CIQRCodeFeature in detector?.features(in: image) ?? [] { print(code.messageString ?? "") }
