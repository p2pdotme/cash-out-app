// wallet.js: connects a browser wallet, such as MetaMask. Using Privy, thirdweb or
// another wallet service? Replace this file: the app only needs a viem WalletClient.
import { createWalletClient, custom, numberToHex } from "viem";
import { network } from "./cash-out.js";

export async function connectWallet() {
  if (!window.ethereum) throw new Error("No wallet found. Open this page in a browser with a wallet, such as MetaMask.");
  const [account] = await window.ethereum.request({ method: "eth_requestAccounts" });
  const chainId = numberToHex(network.chain.id);
  const switchNetwork = () => window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  try {
    await switchNetwork();
  } catch (error) {
    // 4902: the wallet doesn't know this network yet. Some mobile wallets put the code deeper inside.
    if (error.code !== 4902 && error.data?.originalError?.code !== 4902) throw error;
    const { name, nativeCurrency, blockExplorers } = network.chain;
    await window.ethereum.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId, chainName: name, nativeCurrency, rpcUrls: [network.rpc], blockExplorerUrls: [blockExplorers.default.url] }],
    });
    await switchNetwork(); // some wallets add a network without moving to it
  }
  return createWalletClient({ account, chain: network.chain, transport: custom(window.ethereum) });
}
