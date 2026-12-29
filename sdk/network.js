/** Calls the contracts on the Stellar network, in a browser or in Node. */
import { contract, Operation, rpc, TransactionBuilder } from "@stellar/stellar-sdk";

const { SUCCESS } = rpc.Api.GetTransactionStatus;

/** A refusal with the name that the contract gave to it, such as `ImageModified`. */
export class Refusal extends Error {
  constructor(name, hash) {
    super(name);
    this.name = "Refusal";
    this.reason = name;
    /** The failed transaction, if there is one. */
    this.hash = hash;
  }
}

/** Returns the first server that answers, among several that serve the same network. */
export async function findServer(urls) {
  for (const url of urls) {
    try {
      const health = await new rpc.Server(url, { timeout: 8_000 }).getHealth();
      if (health.status === "healthy") return url;
    } catch {
      // Try the next one.
    }
  }
  throw new Error("The Stellar test network does not answer");
}

export class Contract {
  /**
   * @param wasm the compiled contract: it describes its own functions and types
   * @param options `{ contractId, rpcUrl, networkPassphrase }`
   * @param keypair account that pays for transactions; without it, calls are only simulated
   * @param others contracts whose refusals can come through this one
   */
  constructor(wasm, options, keypair, others = []) {
    const signer = keypair && contract.basicNodeSigner(keypair, options.networkPassphrase);
    this.spec = contract.Spec.fromWasm(wasm);
    this.address = options.contractId;
    this.options = options;
    this.keypair = keypair;
    this.server = new rpc.Server(options.rpcUrl);
    this.client = new contract.Client(this.spec, {
      ...options,
      publicKey: keypair?.publicKey(),
      ...signer,
    });
    const own = this.spec.errorCases().map((error) => [error.value, String(error.name)]);
    this.errors = new Map([...others.flatMap((other) => [...other.errors]), ...own]);
  }

  /** Asks the network what a call would do, without sending it. */
  async simulate(method, args = {}) {
    const call = await this.client[method](args, { simulate: false });
    await call.simulate({ restore: false });
    if (rpc.Api.isSimulationError(call.simulation)) throw this.#explain(call.simulation.error);
    const { result } = call;
    return { result: typeof result?.unwrap === "function" ? result.unwrap() : result, call };
  }

  /** Sends a transaction and waits for its result. */
  async send(method, args = {}) {
    const { result, call } = await this.simulate(method, args);
    const sent = await this.#send(call.built);
    if (sent.status !== SUCCESS) throw this.#explain(await this.#failure(sent), sent.txHash);
    // The state may have changed since the simulation: the answer of the network is the good one.
    const value = sent.returnValue && this.spec.funcResToNative(method, sent.returnValue);
    const final = value === undefined ? result : value;
    return {
      result: typeof final?.unwrap === "function" ? final.unwrap() : final,
      hash: sent.txHash,
      fee: Number(sent.resultXdr.feeCharged),
    };
  }

  /**
   * Sends a call that the contract must refuse, so that the refusal is public. The resources come
   * from `good`, a similar call that works. Returns the refusal.
   */
  async sendRefused(method, good, bad) {
    const { call } = await this.simulate(method, good);
    const operation = Operation.invokeContractFunction({
      contract: this.address,
      function: method,
      args: this.spec.funcArgsToScVals(method, bad),
    });
    const { networkPassphrase } = this.options;
    const copy = TransactionBuilder.cloneFrom(call.built, { networkPassphrase });
    const sent = await this.#send(copy.clearOperations().addOperation(operation).build());
    if (sent.status === SUCCESS) throw new Error(`${sent.txHash} was accepted`);
    return this.#explain(await this.#failure(sent), sent.txHash);
  }

  async #send(transaction) {
    transaction.sign(this.keypair);
    let sent = await this.server.sendTransaction(transaction);
    for (let i = 0; sent.status === "TRY_AGAIN_LATER" && i < 5; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      sent = await this.server.sendTransaction(transaction);
    }
    if (sent.status === "ERROR") {
      throw new Error(`The network refused the transaction: ${sent.errorResult?.result?.type}`);
    }
    const answer = await this.server.pollTransaction(sent.hash, { attempts: 40 });
    if (answer.status === "NOT_FOUND") throw new Error(`No answer for transaction ${sent.hash}`);
    return { ...answer, txHash: sent.hash };
  }

  /** The diagnostic of a failed transaction, as text that contains the error code. */
  async #failure(sent) {
    const events = sent.diagnosticEventsXdr ?? [];
    const text = JSON.stringify(events, (_, value) => {
      if (typeof value === "bigint") return String(value);
      return value instanceof Uint8Array ? undefined : value;
    });
    const code = /"type":"scvError","error":\{"type":"sceContract","contractCode":(\d+)/.exec(text);
    return code ? `Error(Contract, #${code[1]})` : `Transaction ${sent.txHash} failed`;
  }

  /** Turns `Error(Contract, #4)` into its name. */
  #explain(text, hash) {
    const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
    const name = this.errors.get(Number(code));
    return name ? new Refusal(name, hash) : new Error(text.split("\n")[0]);
  }
}
