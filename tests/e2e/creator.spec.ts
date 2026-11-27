import { expect, test, type Page } from "@playwright/test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

/**
 * BAJAR Creator Program in the browser. The stand-in EVM wallet signs with a
 * real test key, so sign-in, sessions and governance votes are verified by the
 * server for real. Chain transactions (deploy/contribute) are covered by the
 * integration test against a local EVM; here the pool stops at its published terms.
 */
async function evmWallet(page: Page) {
  const acct = privateKeyToAccount(generatePrivateKey());
  await page.exposeFunction("__evmSign", (hex: string) => acct.signMessage({ message: { raw: hex as `0x${string}` } }));
  await page.addInitScript((address) => {
    const w = window as unknown as { __evmSign: (h: string) => Promise<string> };
    let chainId = "0x2105";
    const provider = {
      isMetaMask: true,
      async request({ method, params }: { method: string; params?: unknown[] }) {
        switch (method) {
          case "eth_requestAccounts": case "eth_accounts": return [address];
          case "eth_chainId": return chainId;
          case "wallet_switchEthereumChain": chainId = (params![0] as { chainId: string }).chainId; return null;
          case "personal_sign": return w.__evmSign(params![0] as string);
          case "eth_getBalance": return "0x0";
          default: return null;
        }
      },
      on() {}, removeListener() {},
    };
    const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info: { uuid: "t", name: "MetaMask", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", rdns: "io.metamask" }, provider }) }));
    window.addEventListener("eip6963:requestProvider", announce);
    announce();
  }, acct.address);
  return acct;
}

test.describe("Creator Program", () => {
  test.setTimeout(120_000);

  test("navigation: Home, Discover, Create, Pools, Wallet", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveText(["Home", "Discover", "Create", "Pools", "Wallet"]);
    await page.goto("/pools");
    await expect(page.getByTestId("pools-explorer")).toContainText("Back projects transparently");
    await expect(page.getByTestId("not-investment")).toBeVisible();
    await page.goto("/create");
    await expect(page.getByTestId("workflow")).toContainText("Compliance review");
    await expect(page.getByTestId("creator-signin")).toBeVisible();
  });

  test("create a project, configure tokenomics, define a pool, run a signed governance vote", async ({ page }) => {
    await evmWallet(page);
    await page.goto("/create");
    await page.getByTestId("creator-signin").getByRole("button", { name: "Connect wallet" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /MetaMask/ }).click(); // connect = one verified signature
    await page.getByTestId("new-project").click({ timeout: 15_000 });
    const f = page.getByTestId("new-project-form");
    const name = `Atlas ${Date.now().toString(36)}`;
    await f.getByLabel("Project name").fill(name);
    await f.getByLabel("Tagline").fill("A community-built open map");
    await f.getByLabel("Description").fill("Open Atlas is a community-built open map. Funds pay for map servers, contributor tooling and an independent security review. ".repeat(1));
    await f.getByLabel("Website").fill("https://example.org");
    await f.getByLabel("Token symbol").fill("ATLAS");
    await f.getByLabel("Total supply").fill("1000000");
    await expect(f.getByTestId("allocation-total")).toContainText("Total 100%");
    await f.getByLabel("Allocation percent").first().fill("40");
    await expect(f.getByTestId("allocation-total")).toContainText("must be 100%");
    await f.getByLabel("Allocation percent").first().fill("50");
    await f.getByTestId("create-project").click();

    // Dashboard with every tab.
    const dash = page.getByTestId("creator-dashboard");
    await expect(dash).toContainText(name, { timeout: 15_000 });
    for (const t of ["overview", "projects", "community", "pools", "tokenomics", "governance", "analytics", "treasury", "settings"]) await expect(page.getByTestId(`tab-${t}`)).toBeVisible();
    await expect(page.getByTestId("audit-log")).toContainText("project · create");

    // Community pool terms (testnet), beneficiary can't be a signer.
    await page.getByTestId("tab-pools").click();
    await page.getByTestId("new-pool").click();
    const pf = page.getByTestId("pool-form");
    await pf.getByLabel("Pool name").fill("Build v1");
    await pf.getByLabel("Goal").fill("500");
    await pf.getByLabel("Funding objective").fill("Pay for map servers and contributor tooling for the first release.");
    await pf.getByLabel("Signers").fill("0x2222222222222222222222222222222222222222 0x3333333333333333333333333333333333333333");
    await pf.getByLabel("Milestone 1 title").fill("Alpha");
    await pf.getByLabel("Milestone 2 title").fill("Public launch");
    await pf.getByLabel("Risks").fill("The project can fail after funds are released; smart contracts may contain bugs; testnet funds have no value.");
    await pf.getByTestId("create-pool").click();
    const pool = page.getByTestId("pool-page");
    await expect(pool).toContainText("Build v1", { timeout: 15_000 });
    await expect(pool.getByTestId("env-testnet")).toBeVisible();
    await expect(pool).toContainText("Not deployed yet");
    await expect(pool.getByTestId("contract-rules")).toContainText("not investments");
    await expect(pool.getByTestId("deploy-pool")).toBeVisible(); // the owner can deploy from their wallet

    // Governance: open a proposal, then vote with a wallet signature (verified server-side).
    await pool.getByRole("link", { name: name }).click();
    await page.getByTestId("project-page").getByRole("link", { name: "Manage" }).click();
    await page.getByTestId("tab-governance").click();
    const gf = page.getByTestId("proposal-form");
    await gf.getByLabel("Proposal title").fill("Adopt the community code of conduct");
    await gf.getByLabel("Proposal description").fill("Adopt the attached code of conduct for all community channels.");
    await gf.getByTestId("create-proposal").click();
    await page.getByTestId("proposals").getByRole("link", { name: /code of conduct/ }).click();
    await page.getByTestId("vote-For").click();
    await expect(page.getByTestId("voted")).toContainText("For", { timeout: 15_000 });
    await expect(page.getByTestId("vote-record")).toContainText("BAJAR governance vote");
  });

  test("review and compliance gates: drafts need detail; mainnet stays locked", async ({ page }) => {
    await evmWallet(page);
    await page.goto("/create");
    await page.getByTestId("creator-signin").getByRole("button", { name: "Connect wallet" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /MetaMask/ }).click();
    await page.getByTestId("new-project").click({ timeout: 15_000 });
    await page.getByTestId("new-project-form").getByLabel("Project name").fill(`Short ${Date.now().toString(36)}`);
    await page.getByTestId("create-project").click();
    await page.getByTestId("submit-review").click({ timeout: 15_000 });
    await expect(page.getByTestId("overview-msg")).toContainText("description of at least 100 characters");
    await page.getByTestId("tab-pools").click();
    await page.getByTestId("new-pool").click();
    await expect(page.getByTestId("pool-form").getByLabel("Network").locator("option", { hasText: "(locked)" })).toHaveCount(1);
  });
});
