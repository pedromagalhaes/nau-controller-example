type Item = Record<string, unknown>

function repeating(history: string[]) {
  return [1, 2, 3].some((width) => {
    const length = Math.max(4, width * 3)
    const tail = history.slice(-length)
    return tail.length === length && tail.every((value, index) => value === tail[index % width])
  })
}

export function compactHistory(input: Item[]) {
  const seen = new Map<string, number>()
  const history: string[] = []
  const duplicates = new Set<number>()
  const completed: number[] = []
  for (const [index, item] of input.entries()) {
    if (item.type === 'reasoning' || item.type === 'function_call') continue
    const call = input[index - 1]
    if (
      item.type !== 'function_call_output' ||
      call?.type !== 'function_call' ||
      typeof call.call_id !== 'string' ||
      !call.call_id ||
      call.call_id !== item.call_id
    ) {
      seen.clear()
      history.length = 0
      continue
    }
    completed.push(index)
    if (
      !['read', 'list', 'check'].includes(String(call.name)) ||
      typeof call.arguments !== 'string'
    ) {
      seen.clear()
      history.length = 0
      continue
    }
    const key = JSON.stringify([call.name, call.arguments, item.output])
    history.push(key)
    if (call.name === 'check') {
      seen.clear()
      continue
    }
    const earlier = seen.get(key)
    if (earlier !== undefined) duplicates.add(earlier)
    seen.set(key, index)
  }
  const obsolete = new Set(completed.slice(0, -2).map((index) => index - 2))
  const items = input.flatMap((item, index) => {
    if (item.type === 'reasoning' && obsolete.has(index)) return []
    if (duplicates.has(index)) {
      const output = '[Identical result retained at the later call]'
      if (JSON.stringify(item.output).length > output.length + 2) return [{ ...item, output }]
    }
    return [item]
  })
  return {
    items,
    calls: completed.length,
    duplicates: duplicates.size,
    stalled: repeating(history),
  }
}
