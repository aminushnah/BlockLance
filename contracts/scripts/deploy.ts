import { mkdirSync, writeFileSync } from "node:fs";
import { ethers, network, run } from "hardhat";

async function main() {
  const minCompleted = Number(process.env.MIN_COMPLETED || 0);
  const escrow = await ethers.deployContract("EscrowContract", [minCompleted]);
  await escrow.waitForDeployment();
  const tx = escrow.deploymentTransaction()!;
  const receipt = await tx.wait(network.name === "sepolia" ? 5 : 1);

  const out = {
    ESCROW_ADDRESS: await escrow.getAddress(),
    LEDGER_ADDRESS: await escrow.ledger(),
    START_BLOCK: receipt!.blockNumber,
  };
  mkdirSync("deployments", { recursive: true });
  writeFileSync(`deployments/${network.name}.json`, JSON.stringify(out, null, 2));
  console.log("Copy these into server/.env:\n" + Object.entries(out).map(([k, v]) => `${k}=${v}`).join("\n"));

  if (network.name === "sepolia" && process.env.ETHERSCAN_API_KEY) {
    await run("verify:verify", { address: out.ESCROW_ADDRESS, constructorArguments: [minCompleted] });
    await run("verify:verify", { address: out.LEDGER_ADDRESS, constructorArguments: [] });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
