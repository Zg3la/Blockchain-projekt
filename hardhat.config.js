require("@nomicfoundation/hardhat-toolbox");
const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");

const SOLC_VERSION = "0.8.24";

/**
 * Offline nacin rada: umjesto preuzimanja sluzbenog binarnog prevodioca koristi se
 * `solc` paket iz node_modules. Korisno u okruzenjima bez pristupa
 * binaries.soliditylang.org (CI, zatvorene mreze).
 *
 *   HARDHAT_LOCAL_SOLC=1 npx hardhat test
 */
subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args, hre, runSuper) => {
  if (process.env.HARDHAT_LOCAL_SOLC === "1" && args.solcVersion === SOLC_VERSION) {
    return {
      compilerPath: require.resolve("solc/soljson.js"),
      isSolcJs: true,
      version: args.solcVersion,
      longVersion: `${args.solcVersion}-solcjs`,
    };
  }
  return runSuper();
});

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: SOLC_VERSION,
    settings: {
      optimizer: { enabled: true, runs: 200 },
    },
  },
  networks: {
    // Lokalni cvor: `npx hardhat node`
    localhost: {
      url: "http://127.0.0.1:8545",
    },
    // Primjer javne testne mreze. Postavi RPC_URL i PRIVATE_KEY u okolini.
    sepolia: {
      url: process.env.RPC_URL || "",
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    },
  },
};
