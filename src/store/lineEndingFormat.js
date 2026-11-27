export const STANDARD_LINE_ENDINGS = {
  CRLF: '\r\n',
  LF: '\n',
  CR: '\r',
}

export function formatTextForSend(text, sequence, autoAppend) {
  const body = text.replace(/\r\n|\r|\n/g, () => sequence)
  return autoAppend && !body.endsWith(sequence) ? body + sequence : body
}

export function parseLineEnding(text) {
  const escapes = { 'r': '\r', 'n': '\n', '\\': '\\' }
  return text.replace(/\\([rn\\])/g, (_, escape) => escapes[escape])
}

export function displayLineEnding(sequence) {
  return sequence.replaceAll('\\', '\\\\').replaceAll('\r', '\\r').replaceAll('\n', '\\n')
}
