const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

const Role = { None: 0, Media: 1, Civil: 2, Academia: 3 };
const Status = { InProgress: 0, Fulfilled: 1, Unfulfilled: 2 };
const Ballot = { None: 0, Fulfilled: 1, Unfulfilled: 2 };

const DAY = 24 * 60 * 60;

async function deployFixture() {
  const [admin, media, civil, academia, outsider, newMedia] = await ethers.getSigners();

  const Registry = await ethers.getContractFactory("PromiseRegistry");
  const registry = await Registry.deploy(media.address, civil.address, academia.address);
  await registry.waitForDeployment();

  return { registry, admin, media, civil, academia, outsider, newMedia };
}

async function samplePromise(overrides = {}) {
  const now = await time.latest();
  return {
    promisor: "Stranka A - Ivan Ivic",
    title: "Izgradnja 200 stanova javnog najma",
    description: "Do kraja mandata izgraditi i useliti najmanje 200 stanova javnog najma u gradu.",
    sourceURI: "ipfs://bafy-primjer-izbornog-programa",
    contentHash: ethers.keccak256(ethers.toUtf8Bytes("izborni program 2024, str. 14")),
    promisedAt: now - 30 * DAY,
    deadline: now + 365 * DAY,
    ...overrides,
  };
}

async function record(registry, signer, overrides) {
  const input = await samplePromise(overrides);
  await registry.connect(signer).recordPromise(input);
  return input;
}

describe("PromiseRegistry", function () {
  describe("postavljanje", function () {
    it("postavlja admina i tri nadzorna tijela", async function () {
      const { registry, admin, media, civil, academia } = await loadFixture(deployFixture);

      expect(await registry.admin()).to.equal(admin.address);
      expect(await registry.monitors()).to.deep.equal([media.address, civil.address, academia.address]);
      expect(await registry.roleOf(media.address)).to.equal(Role.Media);
      expect(await registry.roleOf(civil.address)).to.equal(Role.Civil);
      expect(await registry.roleOf(academia.address)).to.equal(Role.Academia);
    });

    it("kvorum je 2 od 3", async function () {
      const { registry } = await loadFixture(deployFixture);

      expect(await registry.QUORUM()).to.equal(2);
      expect(await registry.MONITOR_COUNT()).to.equal(3);
    });
  });

  describe("nadzorna tijela", function () {
    it("admin mijenja nositelja mjesta i staroj adresi oduzima pravo glasa", async function () {
      const { registry, media, newMedia } = await loadFixture(deployFixture);

      await expect(registry.setMonitor(Role.Media, newMedia.address))
        .to.emit(registry, "MonitorChanged")
        .withArgs(Role.Media, media.address, newMedia.address);

      expect(await registry.roleOf(media.address)).to.equal(Role.None);
      expect(await registry.roleOf(newMedia.address)).to.equal(Role.Media);
    });

    it("nitko osim admina ne mijenja nadzorna tijela", async function () {
      const { registry, media, outsider } = await loadFixture(deployFixture);

      await expect(registry.connect(media).setMonitor(Role.Media, outsider.address)).to.be.revertedWithCustomError(
        registry,
        "NotAdmin",
      );
    });

    it("ista adresa ne moze drzati dva mjesta", async function () {
      const { registry, media } = await loadFixture(deployFixture);

      await expect(registry.setMonitor(Role.Civil, media.address)).to.be.revertedWithCustomError(
        registry,
        "AddressAlreadySeated",
      );
    });

    it("mjesto se moze isprazniti", async function () {
      const { registry, media } = await loadFixture(deployFixture);

      await registry.setMonitor(Role.Media, ethers.ZeroAddress);

      expect(await registry.monitorOf(Role.Media)).to.equal(ethers.ZeroAddress);
      expect(await registry.roleOf(media.address)).to.equal(Role.None);
    });
  });

  describe("unos obecanja", function () {
    it("biljezi tko je dao obecanje, kada, i tko ga je unio", async function () {
      const { registry, media } = await loadFixture(deployFixture);
      const input = await record(registry, media);

      const p = await registry.getPromise(0);
      expect(p.promisor).to.equal(input.promisor);
      expect(p.title).to.equal(input.title);
      expect(p.promisedAt).to.equal(input.promisedAt);
      expect(p.deadline).to.equal(input.deadline);
      expect(p.recordedBy).to.equal(media.address);
      expect(p.status).to.equal(Status.InProgress);
      expect(p.currentRound).to.equal(1);
      expect(await registry.totalPromises()).to.equal(1);
    });

    it("odmah otvara prvi krug glasovanja", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      await expect(registry.recordPromise(await samplePromise()))
        .to.emit(registry, "VotingRoundOpened")
        .withArgs(0, 1, admin.address, 0);

      const [roundNumber, round] = await registry.getCurrentRound(0);
      expect(roundNumber).to.equal(1);
      expect(round.closed).to.equal(false);
    });

    it("nitko izvan registra ne moze unositi obecanja", async function () {
      const { registry, outsider } = await loadFixture(deployFixture);

      await expect(registry.connect(outsider).recordPromise(await samplePromise())).to.be.revertedWithCustomError(
        registry,
        "NotRecorder",
      );
    });

    it("odbija prazan naziv ili davatelja", async function () {
      const { registry } = await loadFixture(deployFixture);

      await expect(registry.recordPromise(await samplePromise({ title: "" }))).to.be.revertedWithCustomError(
        registry,
        "EmptyField",
      );
      await expect(registry.recordPromise(await samplePromise({ promisor: "" }))).to.be.revertedWithCustomError(
        registry,
        "EmptyField",
      );
    });

    it("odbija datum obecanja u buducnosti i rok prije obecanja", async function () {
      const { registry } = await loadFixture(deployFixture);
      const now = await time.latest();

      await expect(
        registry.recordPromise(await samplePromise({ promisedAt: now + 10 * DAY })),
      ).to.be.revertedWithCustomError(registry, "PromisedAtInFuture");

      await expect(
        registry.recordPromise(await samplePromise({ promisedAt: now - 10 * DAY, deadline: now - 20 * DAY })),
      ).to.be.revertedWithCustomError(registry, "DeadlineBeforePromise");
    });
  });

  describe("glasovanje", function () {
    it("dva glasa od tri mijenjaju status u ispunjeno", async function () {
      const { registry, media, civil } = await loadFixture(deployFixture);
      await record(registry, media);

      await expect(registry.connect(media).castVote(0, Ballot.Fulfilled))
        .to.emit(registry, "VoteCast")
        .withArgs(0, 1, Role.Media, media.address, Ballot.Fulfilled);

      expect((await registry.getPromise(0)).status).to.equal(Status.InProgress);

      await expect(registry.connect(civil).castVote(0, Ballot.Fulfilled))
        .to.emit(registry, "StatusChanged")
        .withArgs(0, 1, Status.InProgress, Status.Fulfilled);

      const p = await registry.getPromise(0);
      expect(p.status).to.equal(Status.Fulfilled);

      const [, round] = await registry.getCurrentRound(0);
      expect(round.decided).to.equal(true);
      expect(round.closed).to.equal(true);
      expect(round.outcome).to.equal(Status.Fulfilled);
      expect(round.votesFulfilled).to.equal(2);
    });

    it("dva glasa od tri mijenjaju status u neispunjeno", async function () {
      const { registry, media, academia } = await loadFixture(deployFixture);
      await record(registry, media);

      await registry.connect(media).castVote(0, Ballot.Unfulfilled);
      await registry.connect(academia).castVote(0, Ballot.Unfulfilled);

      expect((await registry.getPromise(0)).status).to.equal(Status.Unfulfilled);
    });

    it("treci glas razrjesava neodluceno 1:1", async function () {
      const { registry, media, civil, academia } = await loadFixture(deployFixture);
      await record(registry, media);

      await registry.connect(media).castVote(0, Ballot.Fulfilled);
      await registry.connect(civil).castVote(0, Ballot.Unfulfilled);

      expect((await registry.getPromise(0)).status).to.equal(Status.InProgress);

      await registry.connect(academia).castVote(0, Ballot.Unfulfilled);

      expect((await registry.getPromise(0)).status).to.equal(Status.Unfulfilled);
      expect(await registry.ballotsOfRound(0, 1)).to.deep.equal([Ballot.Fulfilled, Ballot.Unfulfilled, Ballot.Unfulfilled]);
    });

    it("isto tijelo ne moze glasovati dvaput u istom krugu", async function () {
      const { registry, media } = await loadFixture(deployFixture);
      await record(registry, media);

      await registry.connect(media).castVote(0, Ballot.Fulfilled);

      await expect(registry.connect(media).castVote(0, Ballot.Unfulfilled)).to.be.revertedWithCustomError(
        registry,
        "AlreadyVoted",
      );
    });

    it("tko nije nadzorno tijelo ne moze glasovati", async function () {
      const { registry, media, admin, outsider } = await loadFixture(deployFixture);
      await record(registry, media);

      await expect(registry.connect(outsider).castVote(0, Ballot.Fulfilled)).to.be.revertedWithCustomError(
        registry,
        "NotMonitor",
      );
      // ni admin nema pravo glasa
      await expect(registry.connect(admin).castVote(0, Ballot.Fulfilled)).to.be.revertedWithCustomError(
        registry,
        "NotMonitor",
      );
    });

    it("odbija prazan listic", async function () {
      const { registry, media } = await loadFixture(deployFixture);
      await record(registry, media);

      await expect(registry.connect(media).castVote(0, Ballot.None)).to.be.revertedWithCustomError(
        registry,
        "InvalidBallot",
      );
    });

    it("odbija glas za nepostojece obecanje", async function () {
      const { registry, media } = await loadFixture(deployFixture);

      await expect(registry.connect(media).castVote(7, Ballot.Fulfilled)).to.be.revertedWithCustomError(
        registry,
        "UnknownPromise",
      );
    });

    it("u zatvorenom krugu se vise ne glasuje", async function () {
      const { registry, media, civil, academia } = await loadFixture(deployFixture);
      await record(registry, media);

      await registry.connect(media).castVote(0, Ballot.Fulfilled);
      await registry.connect(civil).castVote(0, Ballot.Fulfilled);

      await expect(registry.connect(academia).castVote(0, Ballot.Unfulfilled)).to.be.revertedWithCustomError(
        registry,
        "RoundNotOpen",
      );
    });

    it("novo tijelo moze glasovati umjesto smijenjenog", async function () {
      const { registry, media, civil, newMedia } = await loadFixture(deployFixture);
      await record(registry, civil);

      await registry.setMonitor(Role.Media, newMedia.address);

      await expect(registry.connect(media).castVote(0, Ballot.Fulfilled)).to.be.revertedWithCustomError(
        registry,
        "NotMonitor",
      );

      await registry.connect(newMedia).castVote(0, Ballot.Fulfilled);
      await registry.connect(civil).castVote(0, Ballot.Fulfilled);

      expect((await registry.getPromise(0)).status).to.equal(Status.Fulfilled);
    });
  });

  describe("krugovi glasovanja", function () {
    it("admin otvara novi krug i odluka se moze revidirati", async function () {
      const { registry, admin, media, civil, academia } = await loadFixture(deployFixture);
      await record(registry, media);

      await registry.connect(media).castVote(0, Ballot.Fulfilled);
      await registry.connect(civil).castVote(0, Ballot.Fulfilled);
      expect((await registry.getPromise(0)).status).to.equal(Status.Fulfilled);

      await expect(registry.openVotingRound(0, 0))
        .to.emit(registry, "VotingRoundOpened")
        .withArgs(0, 2, admin.address, 0);

      await registry.connect(civil).castVote(0, Ballot.Unfulfilled);
      await registry.connect(academia).castVote(0, Ballot.Unfulfilled);

      const p = await registry.getPromise(0);
      expect(p.status).to.equal(Status.Unfulfilled);
      expect(p.currentRound).to.equal(2);

      // trag prvog kruga ostaje citljiv
      const first = await registry.getRound(0, 1);
      expect(first.outcome).to.equal(Status.Fulfilled);
      expect(await registry.ballotsOfRound(0, 1)).to.deep.equal([Ballot.Fulfilled, Ballot.Fulfilled, Ballot.None]);
    });

    it("novi krug se ne otvara dok je tekuci otvoren", async function () {
      const { registry, media } = await loadFixture(deployFixture);
      await record(registry, media);

      await expect(registry.openVotingRound(0, 0)).to.be.revertedWithCustomError(registry, "RoundStillOpen");
    });

    it("krug s rokom istekne bez odluke i zatvara se", async function () {
      const { registry, media, civil } = await loadFixture(deployFixture);
      await record(registry, media);

      await registry.connect(media).castVote(0, Ballot.Fulfilled);
      await registry.connect(civil).castVote(0, Ballot.Fulfilled);

      const closesAt = (await time.latest()) + 7 * DAY;
      await registry.openVotingRound(0, closesAt);

      await registry.connect(media).castVote(0, Ballot.Unfulfilled);
      await time.increaseTo(closesAt + 1);

      await expect(registry.connect(civil).castVote(0, Ballot.Unfulfilled)).to.be.revertedWithCustomError(
        registry,
        "RoundExpired",
      );

      await expect(registry.closeExpiredRound(0)).to.emit(registry, "VotingRoundClosed").withArgs(0, 2, false);

      // status ostaje onakav kakav je bio prije isteklog kruga
      expect((await registry.getPromise(0)).status).to.equal(Status.Fulfilled);
    });

    it("krug bez roka se ne moze zatvoriti zbog isteka", async function () {
      const { registry, media } = await loadFixture(deployFixture);
      await record(registry, media);

      await expect(registry.closeExpiredRound(0)).to.be.revertedWithCustomError(registry, "RoundStillOpen");
    });
  });

  describe("pregled", function () {
    it("vraca stranice registra", async function () {
      const { registry, media } = await loadFixture(deployFixture);

      await record(registry, media, { title: "Obecanje 1" });
      await record(registry, media, { title: "Obecanje 2" });
      await record(registry, media, { title: "Obecanje 3" });

      const page = await registry.getPromises(1, 2);
      expect(page.map((p) => p.title)).to.deep.equal(["Obecanje 2", "Obecanje 3"]);

      expect(await registry.getPromises(10, 5)).to.have.lengthOf(0);
      expect(await registry.getPromises(2, 99)).to.have.lengthOf(1);
    });

    it("oznacava obecanje kojem je rok probijen", async function () {
      const { registry, media, civil } = await loadFixture(deployFixture);
      const now = await time.latest();
      await record(registry, media, { deadline: now + 10 * DAY });

      expect(await registry.isOverdue(0)).to.equal(false);

      await time.increaseTo(now + 11 * DAY);
      expect(await registry.isOverdue(0)).to.equal(true);

      await registry.connect(media).castVote(0, Ballot.Unfulfilled);
      await registry.connect(civil).castVote(0, Ballot.Unfulfilled);

      // rijeseno obecanje vise nije "u kasnjenju"
      expect(await registry.isOverdue(0)).to.equal(false);
    });
  });
});
