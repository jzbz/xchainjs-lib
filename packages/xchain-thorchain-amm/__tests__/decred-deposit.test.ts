import { FeeOption, Network, Protocol } from '@xchainjs/xchain-client'
import { AssetDCR, Client as DcrClient, DCRChain, defaultDCRParams } from '@xchainjs/xchain-decred'
import { CryptoAmount, assetAmount, assetToBase, baseAmount } from '@xchainjs/xchain-util'
import { Wallet } from '@xchainjs/xchain-wallet'

import { ThorchainAction } from '../src/thorchain-action'
import { validateAddress } from '../src/utils'

const TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

describe('ThorchainAction DCR deposit and address validation', () => {
  it('validates Decred mainnet and testnet addresses via validateAddress', async () => {
    const mainAddr = await new DcrClient({
      ...defaultDCRParams,
      network: Network.Mainnet,
      phrase: TEST_PHRASE,
    }).getAddressAsync(0)
    const testAddr = await new DcrClient({
      ...defaultDCRParams,
      network: Network.Testnet,
      phrase: TEST_PHRASE,
    }).getAddressAsync(0)

    expect(validateAddress(Network.Mainnet, DCRChain, mainAddr)).toBe(true)
    expect(validateAddress(Network.Mainnet, DCRChain, testAddr)).toBe(false)
    expect(validateAddress(Network.Testnet, DCRChain, testAddr)).toBe(true)
    expect(validateAddress(Network.Mainnet, DCRChain, 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')).toBe(false)
  })

  it('fetches THORChain fee rates and transfers DCR with swap memo', async () => {
    const fast = baseAmount(10, 8)
    const recipient = await new DcrClient({
      ...defaultDCRParams,
      network: Network.Mainnet,
      phrase: TEST_PHRASE,
    }).getAddressAsync(0)
    const wallet = {
      transfer: jest.fn().mockResolvedValue('dcrtxid'),
      getFeeRates: jest.fn().mockResolvedValue({
        [FeeOption.Average]: baseAmount(10, 8),
        [FeeOption.Fast]: fast,
        [FeeOption.Fastest]: baseAmount(15, 8),
      }),
      getExplorerTxUrl: jest.fn().mockResolvedValue('https://data.dcr.pw/tx/dcrtxid'),
    }

    const amount = new CryptoAmount(assetToBase(assetAmount(1.5, 8)), AssetDCR)
    const memo = '=:BTC.BTC:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'

    const res = await ThorchainAction.makeAction({
      wallet: wallet as unknown as Wallet,
      assetAmount: amount,
      recipient,
      memo,
    })

    expect(wallet.getFeeRates).toHaveBeenCalledWith(DCRChain, Protocol.THORCHAIN)
    expect(wallet.transfer).toHaveBeenCalledWith(
      expect.objectContaining({
        asset: AssetDCR,
        amount: amount.baseAmount,
        recipient,
        memo,
        feeRate: fast,
      }),
    )
    expect(res).toEqual({
      hash: 'dcrtxid',
      url: 'https://data.dcr.pw/tx/dcrtxid',
    })
  })
})
