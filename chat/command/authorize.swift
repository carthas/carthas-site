// The parts of carthas-chat that need the Mac: its security chip and the code for the camera.
import CoreImage
import CryptoKit
import Foundation
import LocalAuthentication

func encode(_ data: Data) -> String {
    data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
}

func create(_ file: URL) throws -> String {
    // userPresence asks for Touch ID or the login password. Without it the chip would sign unasked.
    guard let access = SecAccessControlCreateWithFlags(
        nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .userPresence], nil)
    else { throw CocoaError(.featureUnsupported) }
    let key = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access)
    // The file holds the key sealed by this Mac's chip. No other Mac can open it.
    umask(0o077)
    try key.dataRepresentation.write(to: file, options: .withoutOverwriting)
    return encode(key.publicKey.x963Representation)
}

func load(_ file: URL, _ context: LAContext) throws -> SecureEnclave.P256.Signing.PrivateKey {
    try .init(dataRepresentation: Data(contentsOf: file), authenticationContext: context)
}

func sign(_ file: URL, _ reason: String, _ payload: Data) throws -> String {
    // A new context for every run, with no reuse, so an earlier approval never carries over.
    let context = LAContext()
    context.touchIDAuthenticationAllowableReuseDuration = 0
    context.localizedReason = reason
    return encode(try load(file, context).signature(for: payload).rawRepresentation)
}

// One line for each row, 1 for a dark square.
func draw(_ text: Data) throws -> String {
    let filter = CIFilter(name: "CIQRCodeGenerator", parameters: ["inputMessage": text, "inputCorrectionLevel": "L"])
    guard let image = filter?.outputImage else { throw CocoaError(.featureUnsupported) }
    let width = Int(image.extent.width), height = Int(image.extent.height)
    var pixels = [UInt8](repeating: 0, count: width * height)
    CIContext(options: [.useSoftwareRenderer: true]).render(
        image, toBitmap: &pixels, rowBytes: width, bounds: image.extent, format: .L8, colorSpace: nil)
    return stride(from: 0, to: pixels.count, by: width).map { row in
        pixels[row..<row + width].map { $0 < 128 ? "1" : "0" }.joined()
    }.joined(separator: "\n")
}

let words = Array(CommandLine.arguments.dropFirst())
let input = { FileHandle.standardInput.readDataToEndOfFile() }
do {
    switch (words.first, words.count) {
    case ("create", 2): print(try create(URL(fileURLWithPath: words[1])))
    case ("public", 2): print(encode(try load(URL(fileURLWithPath: words[1]), LAContext()).publicKey.x963Representation))
    case ("sign", 3): print(try sign(URL(fileURLWithPath: words[1]), words[2], input()))
    case ("draw", 1): print(try draw(input()))
    default: exit(64)
    }
} catch {
    exit(1)
}
