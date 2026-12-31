import kotlinx.serialization.json.*

fun main() {
    for (line in generateSequence(::readLine)) {
        val input = Json.parseToJsonElement(line).jsonObject
        val text = input.getValue("text").jsonPrimitive.content
        val path = input["direction"]?.jsonPrimitive?.content
        val result = if (path == null) Decoded(read(text)) else decode(text, path)
        println(buildJsonObject {
            put("verdict", result.verdict)
            result.frame?.let { put("frame", it) }
            result.cursor?.let { put("cursor", it) }
            put("version", FORMAT_VERSION)
        })
    }
}
