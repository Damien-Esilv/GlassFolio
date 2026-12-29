/** What is known of the assets of a wallet (Epic E55 — TGLA-359). */
import { describe, expect, it } from 'vitest';
import { EVM_CHAINS, growsAlone } from '../../../../src/services/connectors/sources/walletAssets';

describe('tokens whose balance grows with no transaction', () => {
  it('staked ether of Lido, the deposits of Aave and the like, told by their CoinGecko id', () => {
    const steth = EVM_CHAINS[0].tokens.find(token => token.symbol === 'STETH');
    expect(growsAlone(steth?.coingeckoId)).toBe(true);
    expect(['aave-v3-usdc', 'aave-v3-weth', 'ether-fi-staked-eth', 'origin-dollar'].map(growsAlone)).toEqual([true, true, true, true]);
  });

  it('not the coins that keep their number and gain value, nor the Aave coin itself', () => {
    expect(['ethereum', 'wrapped-steth', 'rocket-pool-eth', 'aave', 'aave-stkgho', 'aavegotchi', undefined].map(growsAlone)).toEqual([false, false, false, false, false, false, false]);
  });
});
