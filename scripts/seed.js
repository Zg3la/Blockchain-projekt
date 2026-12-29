const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("hardhat");

/**
 * Puni lokalni registar primjerima obecanja i glasova, da sucelje ima sto prikazati.
 * Pokretati tek nakon deploy.js, na istoj mrezi (npr. localhost).
 */

const DAY = 24 * 60 * 60;
const Ballot = { Fulfilled: 1, Unfulfilled: 2 };

const EXAMPLES = [
  {
    promisor: "Stranka A - Ivan Ivic",
    title: "200 stanova javnog najma",
    description: "Izgraditi i useliti najmanje 200 stanova javnog najma do kraja mandata.",
    sourceURI: "https://primjer.hr/program-2024.pdf#str14",
    daysAgo: 400,
    deadlineInDays: 200,
    votes: [Ballot.Fulfilled, Ballot.Fulfilled, null],
  },
  {
    promisor: "Stranka B - Marija Maric",
    title: "Ukidanje parafiskalnih nameta za obrtnike",
    description: "Ukinuti najmanje 30 parafiskalnih nameta u prvoj godini mandata.",
    sourceURI: "https://primjer.hr/sucelje-debata",
    daysAgo: 380,
    deadlineInDays: 15,
    votes: [Ballot.Unfulfilled, null, Ballot.Unfulfilled],
  },
  {
    promisor: "Stranka A - Ivan Ivic",
    title: "Nova zaobilaznica",
    description: "Ishoditi gradevinsku dozvolu i zapoceti radove na zaobilaznici.",
    sourceURI: "https://primjer.hr/konferencija-za-medije",
    daysAgo: 200,
    deadlineInDays: 400,
    votes: [Ballot.Fulfilled, null, null],
  },
  {
    promisor: "Nezavisna lista C",
    title: "Javno dostupan proracun po stavkama",
    description: "Objaviti sve stavke gradskog proracuna u strojno citljivom obliku.",
    sourceURI: "https://primjer.hr/lista-c-program",
    daysAgo: 120,
    deadlineInDays: 600,
    votes: [null, null, null],
  },
];

async function main() {
  const deploymentPath = path.join(__dirname, "..", "web", "deployment.json");
  if (!fs.existsSync(deploymentPath)) {
    throw new Error("Nema web/deployment.json - prvo pokreni scripts/deploy.js");
  }
  const deployment = JSON.parse(fs.readFileSync(deploymentPath, "utf8"));

  const signers = await ethers.getSigners();
  const [admin, media, civil, academia] = signers;
  const monitors = [media, civil, academia];

  const registry = await ethers.getContractAt("PromiseRegistry", deployment.address, admin);
  const now = Math.floor(Date.now() / 1000);

  for (const example of EXAMPLES) {
    const tx = await registry.recordPromise({
      promisor: example.promisor,
      title: example.title,
      description: example.description,
      sourceURI: example.sourceURI,
      contentHash: ethers.keccak256(ethers.toUtf8Bytes(`${example.promisor}|${example.title}`)),
      promisedAt: now - example.daysAgo * DAY,
      deadline: now + example.deadlineInDays * DAY,
    });
    const receipt = await tx.wait();

    const recorded = receipt.logs
      .map((log) => {
        try {
          return registry.interface.parseLog(log);
        } catch {
          return null;
        }
      })
      .find((parsed) => parsed?.name === "PromiseRecorded");
    const promiseId = recorded.args.promiseId;

    console.log(`#${promiseId}  ${example.title}`);

    for (const [index, ballot] of example.votes.entries()) {
      if (ballot === null) continue;
      const current = await registry.getCurrentRound(promiseId);
      if (current[1].closed) break;
      await (await registry.connect(monitors[index]).castVote(promiseId, ballot)).wait();
      console.log(`        glas: ${["mediji", "udruge", "fakulteti"][index]} -> ${ballot === 1 ? "ispunjeno" : "neispunjeno"}`);
    }
  }

  console.log(`\nUkupno obecanja: ${await registry.totalPromises()}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
