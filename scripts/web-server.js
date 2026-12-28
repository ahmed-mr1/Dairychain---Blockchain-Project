// Demo website. Run with:  npm run web
// Starts a local blockchain, deploys DairyChain, loads the reference scenario and serves
// the dashboard (http://localhost:8080) and the consumer page (verify.html?batch=N).
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const hre = require("hardhat");
const { deployConsortium, runHappyPath, ACCOUNT_NAMES } = require("../lib/consortium");

const PORT = Number(process.env.PORT || 8080);
const WEB = path.join(__dirname, "..", "web");
const MNEMONIC = "test test test test test test test test test test test junk"; // Hardhat's public test accounts

const LABELS = {
  admin: ["Consortium admin", "Admin"],
  inspector: ["Food-safety inspector", "Inspector"],
  farmerA: ["Farm A", "Farmer"],
  farmerB: ["Farm B", "Farmer"],
  farmerC: ["Farm C", "Farmer"],
  centre: ["Collection centre", "Collection centre"],
  transporter: ["Transporter", "Transporter"],
  processor: ["Dairy processor", "Processor"],
  retailer: ["Retailer", "Retailer"],
  outsider: ["Outsider (no role)", "None"],
  feedSupplier: ["Feed supplier", "Feed supplier"],
  vet: ["Veterinarian", "Vet"],
  certifier: ["Certification body", "Certifier"],
};
const CONTRACTS = {
  reg: "DairyRegistry", s1: "MilkCollection", s2: "ColdChain", s3: "ProductionRecall",
  s4: "FarmHealth", s5: "FeedSupply", s6: "Certification",
};

let config = null;

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === "IPv4" && !i.internal) return i.address;
  }
  return "localhost";
}

async function setup() {
  const ctx = await deployConsortium();
  const scenario = await runHappyPath(ctx);
  const contracts = {};
  for (const [key, name] of Object.entries(CONTRACTS)) {
    contracts[key] = { name, address: await ctx[key].getAddress(), abi: (await hre.artifacts.readArtifact(name)).abi };
  }
  const accounts = ACCOUNT_NAMES.map((key, i) => {
    const wallet = hre.ethers.HDNodeWallet.fromPhrase(MNEMONIC, undefined, `m/44'/60'/0'/0/${i}`);
    if (wallet.address !== ctx[key].address) throw new Error("Unexpected test account order");
    return { key, name: LABELS[key][0], role: LABELS[key][1], address: wallet.address, privateKey: wallet.privateKey };
  });
  config = { contracts, accounts, scenario, publicUrl: `http://${lanAddress()}:${PORT}` };
}

async function rpc(call) {
  try {
    const result = await hre.network.provider.request({ method: call.method, params: call.params || [] });
    return { jsonrpc: "2.0", id: call.id, result };
  } catch (e) {
    const data = e.data && e.data.data !== undefined ? e.data.data : e.data;
    return { jsonrpc: "2.0", id: call.id, error: { code: e.code || -32603, message: e.message, data } };
  }
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };

const server = http.createServer(async (req, res) => {
  const send = (code, body, type = "application/json") => {
    res.writeHead(code, { "Content-Type": type });
    res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const url = new URL(req.url, "http://x");

  if (req.method === "POST" && url.pathname === "/rpc") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      try {
        const msg = JSON.parse(body);
        send(200, Array.isArray(msg) ? await Promise.all(msg.map(rpc)) : await rpc(msg));
      } catch (e) {
        send(400, { error: e.message });
      }
    });
    return;
  }
  if (url.pathname === "/api/config") return send(200, config);
  if (req.method === "POST" && url.pathname === "/api/reset") {
    await hre.network.provider.request({ method: "hardhat_reset", params: [] });
    await setup();
    console.log("Demo reset.");
    return send(200, { ok: true });
  }

  const file = path.normalize(path.join(WEB, url.pathname === "/" ? "index.html" : url.pathname));
  if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, "Not found", "text/plain");
  send(200, fs.readFileSync(file), TYPES[path.extname(file)] || "application/octet-stream");
});

async function main() {
  console.log("Deploying DairyChain and loading the demo scenario...");
  await setup();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`\nDairyChain demo is running:`);
    console.log(`  Dashboard      http://localhost:${PORT}`);
    console.log(`  Consumer page  ${config.publicUrl}/verify.html?batch=${config.scenario.yogurt}`);
    console.log(`  (phones on the same Wi-Fi can open the consumer page and scan the QR codes)`);
    console.log(`\nPress Ctrl+C to stop.`);
  });
  await new Promise(() => {});
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
