import { Network } from '@xchainjs/xchain-client'
import { baseAmount } from '@xchainjs/xchain-util'
import axios from 'axios'
import MockAdapter from 'axios-mock-adapter'
import {
  SigHashType,
  Transaction,
  addressToScript,
  calcSignatureHash,
  extractNullData,
  mainnet,
  verifyHash,
} from 'dcr-ts'

import {
  AssetDCR,
  Client,
  DCRChain,
  DCR_DECIMAL,
  DcrdataProvider,
  compileMemo,
  defaultDCRParams,
  estimateTxSize,
  getPrefix,
  validateAddress,
} from '../src'

const TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const SAMPLE_TXID = 'a1'.repeat(32)

describe('xchain-decred Client', () => {
  it('derives deterministic Decred mainnet and testnet addresses and validates checksums', async () => {
    const mainClient = new Client({ ...defaultDCRParams, network: Network.Mainnet, phrase: TEST_PHRASE })
    const addr0 = await mainClient.getAddressAsync(0)
    const addr1 = await mainClient.getAddressAsync(1)

    expect(addr0.startsWith('Ds')).toBe(true)
    expect(addr1.startsWith('Ds')).toBe(true)
    expect(addr0).not.toEqual(addr1)
    expect(mainClient.getAddress(0)).toEqual(addr0)
    expect(mainClient.validateAddress(addr0)).toBe(true)
    expect(validateAddress(addr0, Network.Mainnet)).toBe(true)
    expect(validateAddress(addr0, Network.Testnet)).toBe(false)
    expect(getPrefix(Network.Mainnet)).toEqual('Ds')
    expect(getPrefix(Network.Testnet)).toEqual('Ts')

    // Tampered last character fails BLAKE-256 checksum
    const tampered = addr0.slice(0, -1) + (addr0.endsWith('1') ? '2' : '1')
    expect(mainClient.validateAddress(tampered)).toBe(false)
    expect(mainClient.validateAddress('bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh')).toBe(false)

    const testClient = new Client({ ...defaultDCRParams, network: Network.Testnet, phrase: TEST_PHRASE })
    const testAddr = await testClient.getAddressAsync(0)
    expect(testAddr.startsWith('Ts')).toBe(true)
    expect(testClient.validateAddress(testAddr)).toBe(true)
    expect(validateAddress(testAddr, Network.Mainnet)).toBe(false)

    expect(mainClient.getAssetInfo()).toEqual({ asset: AssetDCR, decimal: DCR_DECIMAL })
    expect(DCRChain).toEqual('DCR')
  })

  it('compiles OP_RETURN memos up to 256 bytes (OP_PUSHDATA1 and OP_PUSHDATA2) and rejects 257 bytes', () => {
    const swapMemo = '=:BTC.BTC:bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'
    const script1 = compileMemo(swapMemo)
    expect(script1[0]).toBe(0x6a)
    expect(Buffer.from(extractNullData(new Uint8Array(script1))!).toString('utf8')).toEqual(swapMemo)

    // 250B (THORChain max) and 255B (Maya max) use OP_PUSHDATA1 (0x4c)
    const mayaMemo = `=:ETH.ETH:${'a'.repeat(245)}`
    expect(mayaMemo.length).toBe(255)
    const script255 = compileMemo(mayaMemo)
    expect(script255[0]).toBe(0x6a)
    expect(script255[1]).toBe(0x4c)
    expect(Buffer.from(extractNullData(new Uint8Array(script255))!).toString('utf8')).toEqual(mayaMemo)

    // 256B (dcrd MaxDataCarrierSizeV0) uses OP_PUSHDATA2 (0x4d)
    const maxMemo = 'm'.repeat(256)
    const script256 = compileMemo(maxMemo)
    expect(script256[0]).toBe(0x6a)
    expect(script256[1]).toBe(0x4d)
    expect(Buffer.from(extractNullData(new Uint8Array(script256))!).toString('utf8')).toEqual(maxMemo)

    expect(() => compileMemo('m'.repeat(257))).toThrow(/256-byte/)
    expect(estimateTxSize(1, 2, script1.length)).toBeGreaterThan(250)
  })

  it('supports DcrdataProvider endpoints and automatic failover from primary to fallback', async () => {
    const primaryHttp = axios.create({ baseURL: 'https://data.dcr.pw' })
    const fallbackHttp = axios.create({ baseURL: 'https://dcrdata.org' })
    const primaryMock = new MockAdapter(primaryHttp)
    const fallbackMock = new MockAdapter(fallbackHttp)

    const primaryProvider = new DcrdataProvider('https://data.dcr.pw', AssetDCR, DCR_DECIMAL, primaryHttp)
    const fallbackProvider = new DcrdataProvider('https://dcrdata.org', AssetDCR, DCR_DECIMAL, fallbackHttp)

    const client = new Client({
      ...defaultDCRParams,
      network: Network.Mainnet,
      phrase: TEST_PHRASE,
      dataProviders: [
        {
          [Network.Mainnet]: primaryProvider,
          [Network.Stagenet]: primaryProvider,
          [Network.Testnet]: undefined,
        },
        {
          [Network.Mainnet]: fallbackProvider,
          [Network.Stagenet]: fallbackProvider,
          [Network.Testnet]: undefined,
        },
      ],
    })

    const sender = await client.getAddressAsync(0)
    const senderScriptHex = Buffer.from(addressToScript(sender, mainnet)).toString('hex')

    // Primary serves balance and fee rates
    primaryMock.onGet(`/insight/api/addr/${encodeURIComponent(sender)}`).reply(200, {
      addrStr: sender,
      balance: 2.5,
      balanceSat: 250_000_000,
      unconfirmedBalanceSat: 50_000_000,
    })
    const balances = await client.getBalance(sender)
    expect(balances).toHaveLength(1)
    expect(balances[0].amount.amount().toFixed(0)).toEqual('300000000')

    primaryMock.onGet('/insight/api/utils/estimatefee').reply(200, { '6': 0.0001 })
    const rates = await client.getFeeRates()
    expect(rates.average).toBe(10)
    expect(rates.fast).toBe(10)
    expect(rates.fastest).toBeGreaterThanOrEqual(15)

    // Primary returns 404 for both /addrs/{addr}/txs and /txs -> client automatically fails over to fallback (dcrdata.org)
    primaryMock.onGet(`/insight/api/addrs/${encodeURIComponent(sender)}/txs`).reply(404)
    primaryMock.onGet('/insight/api/txs').reply(404)
    fallbackMock.onGet(`/insight/api/addrs/${encodeURIComponent(sender)}/txs`).reply(200, {
      totalItems: 1,
      items: [
        {
          txid: SAMPLE_TXID,
          blocktime: 1_765_000_000,
          vin: [{ addr: sender, valueSat: 100_000_000 }],
          vout: [{ n: 0, value: 0.99, scriptPubKey: { hex: senderScriptHex, addresses: [sender] } }],
        },
      ],
    })
    const txs = await client.getTransactions({ address: sender, offset: 0, limit: 10 })
    expect(txs.total).toBe(1)
    expect(txs.txs[0].hash).toEqual(SAMPLE_TXID)

    // Provider also supports BitPay Insight /insight/api/txs?address=... fallback when /addrs/:addr/txs returns 404
    const v2Http = axios.create({ baseURL: 'https://insight-v2.example' })
    const v2Mock = new MockAdapter(v2Http)
    const v2Provider = new DcrdataProvider('https://insight-v2.example', AssetDCR, DCR_DECIMAL, v2Http)
    v2Mock.onGet(`/insight/api/addrs/${encodeURIComponent(sender)}/txs`).reply(404)
    v2Mock.onGet('/insight/api/txs').reply(200, {
      pagesTotal: 1,
      txs: [
        {
          txid: SAMPLE_TXID,
          blocktime: 1_765_000_001,
          vin: [{ addr: sender, valueSat: 50_000_000 }],
          vout: [{ n: 0, value: 0.49, scriptPubKey: { hex: senderScriptHex, addresses: [sender] } }],
        },
      ],
    })
    const v2Txs = await v2Provider.getTransactions({ address: sender, offset: 0, limit: 10 })
    expect(v2Txs.txs).toHaveLength(1)
    expect(v2Txs.txs[0].hash).toEqual(SAMPLE_TXID)
  })

  it('builds, signs with valid low-S ECDSA signatures, and broadcasts Decred swap transfers and max sweeps', async () => {
    const http = axios.create({ baseURL: 'https://data.dcr.pw' })
    const mock = new MockAdapter(http)
    const provider = new DcrdataProvider('https://data.dcr.pw', AssetDCR, DCR_DECIMAL, http)

    const client = new Client({
      ...defaultDCRParams,
      network: Network.Mainnet,
      phrase: TEST_PHRASE,
      dataProviders: [
        {
          [Network.Mainnet]: provider,
          [Network.Stagenet]: provider,
          [Network.Testnet]: undefined,
        },
      ],
    })

    const sender = await client.getAddressAsync(0)
    const recipient = await client.getAddressAsync(1)
    const senderScript = addressToScript(sender, mainnet)
    const senderScriptHex = Buffer.from(senderScript).toString('hex')

    mock.onGet(`/insight/api/addr/${encodeURIComponent(sender)}/utxo`).reply(200, [
      {
        address: sender,
        txid: SAMPLE_TXID,
        vout: 0,
        scriptPubKey: senderScriptHex,
        atoms: 200_000_000,
        satoshis: 200_000_000,
        amount: 2.0,
        confirmations: 6,
      },
    ])
    mock.onGet('/insight/api/utils/estimatefee').reply(200, { '6': 0.0001 })

    let capturedRawHex = ''
    mock.onPost('/insight/api/tx/send').reply((config) => {
      const body = JSON.parse(config.data as string) as { rawtx: string }
      capturedRawHex = body.rawtx
      const parsed = Transaction.fromBytes(new Uint8Array(Buffer.from(capturedRawHex, 'hex')))
      return [200, { txid: parsed.txid() }]
    })

    const memo = '=:BTC.BTC:bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'
    const txid = await client.transfer({
      asset: AssetDCR,
      recipient,
      amount: baseAmount(50_000_000, DCR_DECIMAL), // 0.5 DCR
      memo,
    })

    expect(txid).toMatch(/^[0-9a-f]{64}$/)
    expect(capturedRawHex.length).toBeGreaterThan(200)

    // Parse full serialized Decred transaction back and cryptographically verify signature + memo
    const decoded = Transaction.fromBytes(new Uint8Array(Buffer.from(capturedRawHex, 'hex')))
    expect(decoded.txid()).toEqual(txid)
    expect(decoded.inputs).toHaveLength(1)
    expect(decoded.outputs).toHaveLength(3) // recipient + change + OP_RETURN
    expect(decoded.outputs[0].value).toBe(BigInt(50_000_000))
    expect(decoded.outputs[1].value > BigInt(149_000_000)).toBe(true)
    expect(decoded.outputs[2].value).toBe(BigInt(0))
    expect(Buffer.from(extractNullData(decoded.outputs[2].pkScript)!).toString('utf8')).toEqual(memo)

    // Verify P2PKH signature script: <len><derSig || 0x01><0x21><33-byte compressed pubkey>
    const sigScript = decoded.inputs[0].signatureScript
    const sigPushLen = sigScript[0]
    const sigWithHashType = sigScript.subarray(1, 1 + sigPushLen)
    expect(sigWithHashType[sigWithHashType.length - 1]).toBe(SigHashType.All)
    const derSig = sigWithHashType.subarray(0, sigWithHashType.length - 1)
    const pubLen = sigScript[1 + sigPushLen]
    expect(pubLen).toBe(33)
    const pubKey = sigScript.subarray(2 + sigPushLen, 2 + sigPushLen + pubLen)
    const sighash = calcSignatureHash(senderScript, SigHashType.All, decoded, 0)
    expect(verifyHash(sighash, derSig, pubKey)).toBe(true)

    // Also verify transferMax sweeps entire balance with no change output
    const maxRes = await client.transferMax({ recipient, memo })
    expect(maxRes.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(maxRes.maxAmount + maxRes.fee).toBe(200_000_000)
    const decodedMax = Transaction.fromBytes(new Uint8Array(Buffer.from(capturedRawHex, 'hex')))
    expect(decodedMax.outputs).toHaveLength(2) // recipient + OP_RETURN only
  })
})
