const SPECIAL_CHARACTERS = {
    c: "Ø",
    d: "°",
    p: "±",
    "%": "%",
};
const CARET_OFFSET = 64;
const CARET_RANGE = 126;
const SINGLE_LETTER_COMMANDS = "PNLlOoKkX";
function decodeCarets(text) {
    return text.replace(/\^(.)/g, (_, char) => String.fromCharCode((((char.charCodeAt(0) - CARET_OFFSET) % CARET_RANGE) + CARET_RANGE) % CARET_RANGE));
}
export function decodeUnicodeEscapes(text) {
    return text.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}
export function plainText(text) {
    return decodeCarets(text)
        .replace(/[\r\n]/g, "")
        .replace(/\^+$/, "")
        .replace(/%%([cdp%kou]|$)/gi, (_, code) => SPECIAL_CHARACTERS[code.toLowerCase()] ?? "");
}
export function plainMultilineText(text) {
    const raw = decodeCarets(text);
    const chars = [];
    let position = 0;
    while (position < raw.length) {
        const char = raw[position++];
        if (char === "{" || char === "}")
            continue;
        if (char === "%") {
            if (raw[position] !== "%") {
                chars.push(char);
                continue;
            }
            const code = raw[position + 1] ?? "";
            position += 2;
            chars.push(SPECIAL_CHARACTERS[code.toLowerCase()] ?? (code && `%%${code}`));
            continue;
        }
        if (char !== "\\") {
            chars.push(char);
            continue;
        }
        if (position >= raw.length)
            break;
        const command = raw[position++];
        if ("\\{}".includes(command)) {
            chars.push(command);
        }
        else if (command === "P") {
            chars.push("\n");
        }
        else if (command === "N" || command === "~") {
            chars.push(" ");
        }
        else if ("UM".includes(command) && raw[position] === "+") {
            chars.push("\\", command);
        }
        else if (!SINGLE_LETTER_COMMANDS.includes(command)) {
            const end = raw.indexOf(";", position);
            const argument = raw.slice(position, end < 0 ? raw.length : end);
            if (command === "S")
                chars.push(argument);
            if (end < 0)
                chars.push("\\", command);
            else
                position = end + 1;
        }
    }
    return chars.join("");
}
