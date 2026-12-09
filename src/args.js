// PQ ACCOUNTS: strict command-line arguments. A flag these tools do not know is an error, never ignored: an ignored
// --rpc or --chain would silently fall back to the default network, and a command meant for one chain would go to another.
export function checkArgs(argv, { value = [], bool = [], positional = 0 } = {}) {
  const takesValue = new Set(value), isBool = new Set([...bool, 'help']);
  let free = 0;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h') continue;
    if (a.startsWith('--')) {
      const name = a.slice(2);
      if (isBool.has(name)) continue;
      if (!takesValue.has(name)) throw new Error(`unknown flag: ${/\s/.test(a) ? JSON.stringify(a) + ' (one argument holding several flags: check the quoting)' : a}`);
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      i++;
    } else if (++free > positional) throw new Error(`unexpected argument: ${a}`);
  }
}
