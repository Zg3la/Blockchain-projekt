const fs = require("node:fs");
const path = require("node:path");
const { ethers, network } = require("hardhat");

/**
 * Postavlja PromiseRegistry i zapisuje adresu + ABI u web/deployment.json
 * kako bi ga web sucelje moglo samo ucitati.
 *
 * Adrese nadzornih tijela dolaze iz okoline:
 *   MONITOR_MEDIA, MONITOR_CIVIL, MONITOR_ACADEMIA
 * Ako nisu zadane, uzimaju se lokalni potpisnici #1, #2 i #3.
 */
async function main() {
  const signers = await ethers.getSigners();
  const [admin] = signers;

  const media = process.env.MONITOR_MEDIA || signers[1]?.address;
  const civil = process.env.MONITOR_CIVIL || signers[2]?.address;
  const academia = process.env.MONITOR_ACADEMIA || signers[3]?.address;

  if (!media || !civil || !academia) {
    throw new Error("Nedostaju adrese nadzornih tijela (MONITOR_MEDIA, MONITOR_CIVIL, MONITOR_ACADEMIA).");
  }

  console.log(`Mreza:    ${network.name}`);
  console.log(`Admin:    ${admin.address}`);
  console.log(`Mediji:   ${media}`);
  console.log(`Udruge:   ${civil}`);
  console.log(`Fakultet: ${academia}`);

  const Registry = await ethers.getContractFactory("PromiseRegistry");
  const registry = await Registry.deploy(media, civil, academia);
  await registry.waitForDeployment();

  const address = await registry.getAddress();
  console.log(`\nPromiseRegistry: ${address}`);

  const artifact = require("../artifacts/contracts/PromiseRegistry.sol/PromiseRegistry.json");
  const output = {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    // Sucelje ovim cita lanac kad nema novcanika u pregledniku.
    rpc: network.config.url || (network.name === "localhost" ? "http://127.0.0.1:8545" : ""),
    address,
    admin: admin.address,
    monitors: { media, civil, academia },
    deployedAt: new Date().toISOString(),
    abi: artifact.abi,
  };

  const target = path.join(__dirname, "..", "web", "deployment.json");
  fs.writeFileSync(target, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`Zapisano u ${path.relative(process.cwd(), target)}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
