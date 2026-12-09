// PQ ACCOUNTS: built-in network profiles, so that commands are short. A profile is public configuration and nothing else:
// where the chain is and which deployed contracts to talk to. It holds no key.
//
// How the tools choose:
//   --network <name>                         that profile
//   none of --network, --rpc, --chain, --profile   the default profile (robinhood-testnet)
//   --rpc / --chain / --profile without --network  no profile at all: nothing from the testnet is assumed for another chain
// Explicit flags win over a --profile file, which wins over the built-in profile.
import { readFileSync } from 'node:fs';

export const NETWORKS = Object.freeze({
  'robinhood-testnet': Object.freeze({
    name: 'Robinhood Chain testnet',
    testnet: true,
    rpc: 'https://rpc.testnet.chain.robinhood.com',
    chainId: 46630,
    factory: '0x34f851113eedfd741103Ed0b873FAa00ec3de5CA',
    // a valueless ERC-20 ("PQT", 6 decimals) with an open mint(address,uint256)
    token: '0x38fcAde7ef52BC42e59c359B5fFaab5B0b29dB4e',
    testToken: '0x38fcAde7ef52BC42e59c359B5fFaab5B0b29dB4e',
    explorer: 'https://explorer.testnet.chain.robinhood.com',
    faucet: 'https://faucet.testnet.chain.robinhood.com',
  }),
});
export const DEFAULT_NETWORK = 'robinhood-testnet';

/// The built-in profile these arguments select ({} when the caller configured a chain of their own).
export function builtinFor({ network, rpc, chain, profile } = {}) {
  if (network !== undefined) {
    const n = NETWORKS[network];
    if (!n) throw new Error(`no such network: ${network} (known: ${Object.keys(NETWORKS).join(', ')})`);
    return { network, ...n };
  }
  if (rpc === undefined && chain === undefined && profile === undefined) return { network: DEFAULT_NETWORK, ...NETWORKS[DEFAULT_NETWORK] };
  return {};
}

/// One settings object from command-line arguments: flags over the --profile file over the built-in profile.
/// `argv` is process.argv.slice(2). Returns { get(name, flag?), builtin, profile }.
export function settings(argv) {
  const opt = (n) => { const i = argv.indexOf(`--${n}`); return i < 0 ? undefined : argv[i + 1]; };
  const profileFile = opt('profile');
  const profile = profileFile ? JSON.parse(readFileSync(profileFile, 'utf8')) : {};
  const builtin = builtinFor({ network: opt('network'), rpc: opt('rpc'), chain: opt('chain'), profile: profileFile });
  const flagOf = (name) => name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
  return { builtin, profile, get: (name, flag = flagOf(name)) => opt(flag) ?? profile[name] ?? builtin[name] };
}
