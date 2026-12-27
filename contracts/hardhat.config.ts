import "@nomicfoundation/hardhat-toolbox";
import "dotenv/config";
import type { HardhatUserConfig } from "hardhat/config";

const accounts = process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [];

const config: HardhatUserConfig = {
  solidity: { version: "0.8.26", settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" } },
  networks: {
    sepolia: { url: process.env.SEPOLIA_RPC_URL || "", accounts, chainId: 11155111 },
    mainnet: { url: process.env.MAINNET_RPC_URL || "", accounts, chainId: 1 },
  },
  etherscan: { apiKey: process.env.ETHERSCAN_API_KEY || "" },
};

export default config;
