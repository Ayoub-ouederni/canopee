/** Calls the contracts on the Stellar network, in a browser or in Node. */
import {
  contract,
  Operation,
  rpc,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";

const { SUCCESS } = rpc.Api.GetTransactionStatus;
const FRIENDBOT = "https://friendbot.stellar.org";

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

/** A transaction that the network did not take. It changed nothing and cost nothing. */
class NotTaken extends Error {}

/** Runs a job again when a server stumbles. The refusals of a contract are final. */
export async function retry(job, times = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await job();
    } catch (error) {
      if (error instanceof Refusal || attempt === times) throw error;
      await pause(1_500 * attempt);
    }
  }
}

function pause(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Asks the free service of the test network for a funded account. */
export function askFriendbot(keypair) {
  return retry(async () => {
    const answer = await fetch(`${FRIENDBOT}?addr=${keypair.publicKey()}`);
    if (answer.ok || (await answer.text()).includes("already funded")) return;
    throw new Error("The free account service of the test network does not answer");
  });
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

/**
 * Makes a new contract with a code that is already on the network.
 *
 * @param options `{ rpcUrl, networkPassphrase }`
 * @param wasmHash the hash of the code, in hexadecimal
 * @param args what its constructor needs
 * @param keypair account that pays
 */
export async function deploy(options, wasmHash, args, keypair) {
  const { rpcUrl, networkPassphrase } = options;
  const call = await retry(() =>
    contract.Client.deploy(args, {
      rpcUrl,
      networkPassphrase,
      ...contract.basicNodeSigner(keypair, networkPassphrase),
      publicKey: keypair.publicKey(),
      wasmHash,
      format: "hex",
    }),
  );
  const { result, sendTransactionResponse } = await call.signAndSend();
  return { address: result.options.contractId, hash: sendTransactionResponse.hash };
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
  simulate(method, args = {}) {
    return retry(() => this.#simulate(method, args), 5);
  }

  async #simulate(method, args) {
    const call = await this.client[method](args, { simulate: false });
    await call.simulate({ restore: false });
    if (rpc.Api.isSimulationError(call.simulation)) throw this.#explain(call.simulation.error);
    const { result } = call;
    return { result: typeof result?.unwrap === "function" ? result.unwrap() : result, call };
  }

  /** Sends a transaction and waits for its result. */
  async send(method, args = {}) {
    const { result, hash } = await retry(async () => {
      const { result, call } = await this.#simulate(method, args);
      return { result, hash: await this.#submit(call.built) };
    });
    const sent = await this.#wait(hash);
    if (sent.status !== SUCCESS) throw this.#explain(this.#failure(sent), sent.txHash);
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
   * Sends a call that the contract must refuse, so that the refusal is public. The network cannot
   * plan a call that fails, so its resources come from `others`: simulated calls that work and that
   * together read the same storage. Returns the refusal.
   */
  async sendRefused(method, args, others) {
    const values = this.spec.funcArgsToScVals(method, args);
    const model = others.find(({ built }) => built.operations[0].auth?.length) ?? others[0];
    const operation = Operation.invokeContractFunction({
      contract: this.address,
      function: method,
      args: values,
      // The account that sends the transaction also approves these arguments.
      auth: (model.built.operations[0].auth ?? []).map((entry) => approve(entry, values)),
    });
    const copy = TransactionBuilder.cloneFrom(others[0].built, {
      networkPassphrase: this.options.networkPassphrase,
      sorobanData: others.map((call) => call.simulationData.transactionData).reduce(combine),
    });
    const hash = await this.#submit(copy.clearOperations().addOperation(operation).build());
    const sent = await this.#wait(hash);
    if (sent.status === SUCCESS) throw new Error(`${sent.txHash} was accepted`);
    return this.#explain(this.#failure(sent), sent.txHash);
  }

  /** Gives a transaction to the network, and returns its hash. */
  async #submit(transaction) {
    transaction.sign(this.keypair);
    const sent = await retry(async () => {
      // The network runs a transaction once, even if it gets it several times.
      const sent = await this.server.sendTransaction(transaction);
      if (sent.status === "TRY_AGAIN_LATER") throw new NotTaken("The test network is too busy");
      return sent;
    }, 5);
    if (sent.status === "ERROR") {
      throw new NotTaken(
        `The network did not take the transaction: ${sent.errorResult?.result?.type}`,
      );
    }
    return sent.hash;
  }

  /** Waits until a transaction is in a ledger. */
  async #wait(hash) {
    const answer = await retry(() => this.server.pollTransaction(hash, { attempts: 60 }));
    if (answer.status === "NOT_FOUND") throw new Error(`No answer for transaction ${hash}`);
    return { ...answer, txHash: hash };
  }

  /** The diagnostic of a failed transaction, as text that contains the error code. */
  #failure(sent) {
    const events = sent.diagnosticEventsXdr ?? [];
    const text = JSON.stringify(events, (_, value) => {
      if (typeof value === "bigint") return String(value);
      return value instanceof Uint8Array ? undefined : value;
    });
    const code = /"error":\{"contract":(\d+)\}/.exec(text);
    return code ? `Error(Contract, #${code[1]})` : `Transaction ${sent.txHash} failed`;
  }

  /** Turns `Error(Contract, #4)` into its name. */
  #explain(text, hash) {
    const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
    const name = this.errors.get(Number(code));
    return name ? new Refusal(name, hash) : new Error(text.split("\n")[0]);
  }
}

/** Enough resources and storage for two calls, within the limits of one transaction. */
function combine(a, b) {
  const [first, second] = [new SorobanDataBuilder(a), new SorobanDataBuilder(b)];
  const name = (key) => key.toXDR("base64");
  const merge = (...keys) => [...new Map(keys.flat().map((key) => [name(key), key])).values()];
  const written = merge(first.getReadWrite(), second.getReadWrite());
  const names = new Set(written.map(name));
  const read = merge(first.getReadOnly(), second.getReadOnly());
  const sum = (field) => Number(a.resources[field]) + Number(b.resources[field]);
  return first
    .setFootprint(
      read.filter((key) => !names.has(name(key))),
      written,
    )
    .setResources(
      Math.min(sum("instructions"), 400_000_000),
      sum("diskReadBytes"),
      sum("writeBytes"),
    )
    .setResourceFee((BigInt(a.resourceFee) + BigInt(b.resourceFee)).toString())
    .build();
}

/** The same approval, for other arguments. */
function approve({ credentials, rootInvocation }, args) {
  const { contractAddress, functionName } = rootInvocation.function.value;
  const { subInvocations } = rootInvocation;
  const call = new xdr.InvokeContractArgs({ contractAddress, functionName, args });
  return new xdr.SorobanAuthorizationEntry({
    credentials,
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
      subInvocations,
    }),
  });
}
