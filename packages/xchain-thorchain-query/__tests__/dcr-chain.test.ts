import BigNumber from 'bignumber.js'

import { InboundDetail } from '../src/types'
import { AssetDCR, DCRChain } from '../src/utils/const'
import { calcNetworkFee, calcOutboundFee, getChain, getChainAsset } from '../src/utils/utils'

const mockDcrInbound: InboundDetail = {
  chain: DCRChain,
  address: 'DsMockVaultAddress',
  gasRate: new BigNumber(10),
  gasRateUnits: 'atomsperbyte',
  outboundTxSize: new BigNumber(1000),
  outboundFee: new BigNumber(10000),
  haltedChain: false,
  haltedTrading: false,
  haltedLP: false,
}

describe('DCR chain helpers', () => {
  it('Should resolve DCRChain and AssetDCR', () => {
    expect(getChain('DCR')).toBe(DCRChain)
    expect(getChainAsset(DCRChain)).toEqual(AssetDCR)
    expect(AssetDCR.chain).toBe('DCR')
    expect(AssetDCR.symbol).toBe('DCR')
  })

  it('Should calculate DCR inbound network fee from gasRate * outboundTxSize', () => {
    const fee = calcNetworkFee(AssetDCR, mockDcrInbound)
    expect(fee.asset).toEqual(AssetDCR)
    expect(fee.baseAmount.amount().toNumber()).toBe(10000)
  })

  it('Should calculate DCR outbound fee', () => {
    const fee = calcOutboundFee(AssetDCR, mockDcrInbound)
    expect(fee.asset).toEqual(AssetDCR)
    expect(fee.baseAmount.amount().toNumber()).toBe(10000)
  })
})
