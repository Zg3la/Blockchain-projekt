// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title PromiseRegistry
 * @notice On-chain registry of political campaign promises whose fulfillment is
 *         decided by three independent monitoring bodies: media, civil society
 *         organizations and academia (faculties).
 *
 *         Design rules:
 *         - The text of a promise is immutable once recorded. Only its status moves.
 *         - A status change requires a 2-of-3 majority of the monitoring bodies.
 *         - Every promise carries who gave it and when it was given.
 *         - The full history (who voted what, when, and how the status moved) is
 *           reconstructible from events alone.
 */
contract PromiseRegistry {
    // --------------------------------------------------------------------
    // Types
    // --------------------------------------------------------------------

    /// @notice The three independent monitoring bodies. `None` means "not a monitor".
    enum Role {
        None, // 0
        Media, // 1 - mediji
        Civil, // 2 - udruge civilnog drustva
        Academia // 3 - fakulteti
    }

    /// @notice Lifecycle status of a promise.
    enum Status {
        InProgress, // 0 - u toku
        Fulfilled, // 1 - ispunjeno
        Unfulfilled // 2 - neispunjeno
    }

    /// @notice A single monitor's ballot inside one voting round.
    enum Ballot {
        None, // 0 - has not voted in this round
        Fulfilled, // 1
        Unfulfilled // 2
    }

    struct Promise {
        uint64 promisedAt; // when the promise was publicly given
        uint64 deadline; // declared deadline for fulfillment, 0 = none
        uint64 recordedAt; // block timestamp of registration
        address recordedBy; // who entered it into the registry
        Status status;
        uint32 currentRound; // 1-based; always >= 1 after registration
        string promisor; // politician or party that gave the promise
        string title;
        string description; // what exactly counts as fulfillment
        string sourceURI; // link / IPFS CID of the source (program, video, ...)
        bytes32 contentHash; // hash of the full off-chain record
    }

    /// @dev Input bundle for {recordPromise}, kept as a struct to avoid stack-too-deep.
    struct PromiseInput {
        string promisor;
        string title;
        string description;
        string sourceURI;
        bytes32 contentHash;
        uint64 promisedAt;
        uint64 deadline;
    }

    struct Round {
        uint64 openedAt;
        uint64 closesAt; // 0 = stays open until decided
        address openedBy;
        bool decided; // true once a 2-of-3 majority was reached
        bool closed; // true once decided or closed after expiry
        Status outcome; // meaningful only when `decided`
        uint8 votesFulfilled;
        uint8 votesUnfulfilled;
    }

    // --------------------------------------------------------------------
    // Constants
    // --------------------------------------------------------------------

    /// @notice Number of monitoring bodies.
    uint8 public constant MONITOR_COUNT = 3;

    /// @notice Votes needed for a status change (2 of 3).
    uint8 public constant QUORUM = 2;

    // --------------------------------------------------------------------
    // Storage
    // --------------------------------------------------------------------

    /// @notice Administrator of the registry: appoints monitoring bodies.
    address public admin;

    /// @notice Address currently holding each monitoring seat.
    mapping(Role => address) public monitorOf;

    /// @notice Seat held by an address, if any.
    mapping(address => Role) public roleOf;

    Promise[] private _promises;

    /// promiseId => round number => round
    mapping(uint256 => mapping(uint32 => Round)) private _rounds;

    /// promiseId => round number => role => ballot
    mapping(uint256 => mapping(uint32 => mapping(Role => Ballot))) private _ballots;

    // --------------------------------------------------------------------
    // Events
    // --------------------------------------------------------------------

    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);

    event MonitorChanged(Role indexed role, address indexed previousMonitor, address indexed newMonitor);

    event PromiseRecorded(
        uint256 indexed promiseId,
        address indexed recordedBy,
        string promisor,
        string title,
        uint64 promisedAt,
        uint64 deadline,
        bytes32 contentHash
    );

    event VotingRoundOpened(uint256 indexed promiseId, uint32 indexed round, address indexed openedBy, uint64 closesAt);

    event VoteCast(uint256 indexed promiseId, uint32 indexed round, Role indexed role, address monitor, Ballot ballot);

    event StatusChanged(uint256 indexed promiseId, uint32 indexed round, Status previousStatus, Status newStatus);

    event VotingRoundClosed(uint256 indexed promiseId, uint32 indexed round, bool decided);

    // --------------------------------------------------------------------
    // Errors
    // --------------------------------------------------------------------

    error NotAdmin();
    error NotMonitor();
    error NotRecorder();
    error InvalidRole();
    error ZeroAddress();
    error AddressAlreadySeated();
    error UnknownPromise();
    error EmptyField();
    error PromisedAtInFuture();
    error DeadlineBeforePromise();
    error RoundNotOpen();
    error RoundExpired();
    error AlreadyVoted();
    error InvalidBallot();
    error RoundStillOpen();
    error RoundAlreadyClosed();
    error ClosesAtInPast();

    // --------------------------------------------------------------------
    // Modifiers
    // --------------------------------------------------------------------

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    /// @dev Admin and all seated monitors may enter promises into the registry.
    modifier onlyRecorder() {
        if (msg.sender != admin && roleOf[msg.sender] == Role.None) revert NotRecorder();
        _;
    }

    modifier promiseExists(uint256 promiseId) {
        if (promiseId >= _promises.length) revert UnknownPromise();
        _;
    }

    // --------------------------------------------------------------------
    // Construction
    // --------------------------------------------------------------------

    /**
     * @param media    address of the media monitoring body
     * @param civil    address of the civil society monitoring body
     * @param academia address of the academic monitoring body
     */
    constructor(address media, address civil, address academia) {
        admin = msg.sender;
        emit AdminTransferred(address(0), msg.sender);

        _setMonitor(Role.Media, media);
        _setMonitor(Role.Civil, civil);
        _setMonitor(Role.Academia, academia);
    }

    // --------------------------------------------------------------------
    // Administration
    // --------------------------------------------------------------------

    function transferAdmin(address newAdmin) external onlyAdmin {
        if (newAdmin == address(0)) revert ZeroAddress();
        emit AdminTransferred(admin, newAdmin);
        admin = newAdmin;
    }

    /**
     * @notice Replace the address holding a monitoring seat.
     * @dev Pass `address(0)` to vacate the seat. A vacant seat lowers the number of
     *      possible votes but never the 2-of-3 quorum.
     */
    function setMonitor(Role role, address monitor) external onlyAdmin {
        _setMonitor(role, monitor);
    }

    function _setMonitor(Role role, address monitor) private {
        if (role == Role.None) revert InvalidRole();
        if (monitor != address(0) && roleOf[monitor] != Role.None) revert AddressAlreadySeated();

        address previous = monitorOf[role];
        if (previous != address(0)) {
            roleOf[previous] = Role.None;
        }

        monitorOf[role] = monitor;
        if (monitor != address(0)) {
            roleOf[monitor] = role;
        }

        emit MonitorChanged(role, previous, monitor);
    }

    // --------------------------------------------------------------------
    // Promises
    // --------------------------------------------------------------------

    /**
     * @notice Record a campaign promise. The text is immutable from here on.
     * @dev Opens voting round 1 immediately, so the monitoring bodies can rule on
     *      the promise at any point in its life.
     * @return promiseId identifier of the new promise
     */
    function recordPromise(PromiseInput calldata input) external onlyRecorder returns (uint256 promiseId) {
        if (bytes(input.promisor).length == 0) revert EmptyField();
        if (bytes(input.title).length == 0) revert EmptyField();
        if (input.promisedAt == 0 || input.promisedAt > block.timestamp) revert PromisedAtInFuture();
        if (input.deadline != 0 && input.deadline < input.promisedAt) revert DeadlineBeforePromise();

        promiseId = _promises.length;

        _promises.push(
            Promise({
                promisedAt: input.promisedAt,
                deadline: input.deadline,
                recordedAt: uint64(block.timestamp),
                recordedBy: msg.sender,
                status: Status.InProgress,
                currentRound: 1,
                promisor: input.promisor,
                title: input.title,
                description: input.description,
                sourceURI: input.sourceURI,
                contentHash: input.contentHash
            })
        );

        emit PromiseRecorded(
            promiseId,
            msg.sender,
            input.promisor,
            input.title,
            input.promisedAt,
            input.deadline,
            input.contentHash
        );

        _openRound(promiseId, 1, 0);
    }

    // --------------------------------------------------------------------
    // Voting
    // --------------------------------------------------------------------

    /**
     * @notice Cast this monitoring body's ballot in the promise's current round.
     * @dev One ballot per seat per round; it cannot be changed. A seat that reaches
     *      {QUORUM} identical ballots decides the round and moves the status.
     */
    function castVote(uint256 promiseId, Ballot ballot) external promiseExists(promiseId) {
        Role role = roleOf[msg.sender];
        if (role == Role.None) revert NotMonitor();
        if (ballot != Ballot.Fulfilled && ballot != Ballot.Unfulfilled) revert InvalidBallot();

        Promise storage p = _promises[promiseId];
        uint32 roundNumber = p.currentRound;
        Round storage round = _rounds[promiseId][roundNumber];

        if (round.closed) revert RoundNotOpen();
        if (round.closesAt != 0 && block.timestamp > round.closesAt) revert RoundExpired();
        if (_ballots[promiseId][roundNumber][role] != Ballot.None) revert AlreadyVoted();

        _ballots[promiseId][roundNumber][role] = ballot;

        uint8 tally;
        if (ballot == Ballot.Fulfilled) {
            tally = ++round.votesFulfilled;
        } else {
            tally = ++round.votesUnfulfilled;
        }

        emit VoteCast(promiseId, roundNumber, role, msg.sender, ballot);

        if (tally >= QUORUM) {
            Status outcome = ballot == Ballot.Fulfilled ? Status.Fulfilled : Status.Unfulfilled;
            Status previous = p.status;

            round.decided = true;
            round.closed = true;
            round.outcome = outcome;
            p.status = outcome;

            emit StatusChanged(promiseId, roundNumber, previous, outcome);
            emit VotingRoundClosed(promiseId, roundNumber, true);
        }
    }

    /**
     * @notice Open a new voting round for a promise whose current round is closed.
     * @dev Used to revisit a decision, e.g. when a measure that was marked fulfilled
     *      is later reversed, or after a round expired without a majority.
     * @param closesAt unix timestamp after which no vote is accepted; 0 = open-ended
     */
    function openVotingRound(uint256 promiseId, uint64 closesAt) external onlyAdmin promiseExists(promiseId) {
        Promise storage p = _promises[promiseId];
        Round storage current = _rounds[promiseId][p.currentRound];

        if (!current.closed) revert RoundStillOpen();
        if (closesAt != 0 && closesAt <= block.timestamp) revert ClosesAtInPast();

        uint32 next = p.currentRound + 1;
        p.currentRound = next;
        _openRound(promiseId, next, closesAt);
    }

    /**
     * @notice Close a round that ran past its deadline without reaching a majority.
     * @dev Callable by anyone; the status is left untouched.
     */
    function closeExpiredRound(uint256 promiseId) external promiseExists(promiseId) {
        Promise storage p = _promises[promiseId];
        uint32 roundNumber = p.currentRound;
        Round storage round = _rounds[promiseId][roundNumber];

        if (round.closed) revert RoundAlreadyClosed();
        if (round.closesAt == 0 || block.timestamp <= round.closesAt) revert RoundStillOpen();

        round.closed = true;
        emit VotingRoundClosed(promiseId, roundNumber, false);
    }

    function _openRound(uint256 promiseId, uint32 roundNumber, uint64 closesAt) private {
        _rounds[promiseId][roundNumber] = Round({
            openedAt: uint64(block.timestamp),
            closesAt: closesAt,
            openedBy: msg.sender,
            decided: false,
            closed: false,
            outcome: Status.InProgress,
            votesFulfilled: 0,
            votesUnfulfilled: 0
        });

        emit VotingRoundOpened(promiseId, roundNumber, msg.sender, closesAt);
    }

    // --------------------------------------------------------------------
    // Views
    // --------------------------------------------------------------------

    function totalPromises() external view returns (uint256) {
        return _promises.length;
    }

    function getPromise(uint256 promiseId) external view promiseExists(promiseId) returns (Promise memory) {
        return _promises[promiseId];
    }

    /// @notice Page through the registry, newest ids last.
    function getPromises(uint256 offset, uint256 limit) external view returns (Promise[] memory page) {
        uint256 total = _promises.length;
        if (offset >= total) return new Promise[](0);

        uint256 end = offset + limit;
        if (end > total) end = total;

        page = new Promise[](end - offset);
        for (uint256 i = offset; i < end; ++i) {
            page[i - offset] = _promises[i];
        }
    }

    function getRound(uint256 promiseId, uint32 roundNumber) external view promiseExists(promiseId) returns (Round memory) {
        return _rounds[promiseId][roundNumber];
    }

    function getCurrentRound(uint256 promiseId) external view promiseExists(promiseId) returns (uint32 roundNumber, Round memory round) {
        roundNumber = _promises[promiseId].currentRound;
        round = _rounds[promiseId][roundNumber];
    }

    function ballotOf(uint256 promiseId, uint32 roundNumber, Role role) external view returns (Ballot) {
        return _ballots[promiseId][roundNumber][role];
    }

    /// @notice Ballots of all three seats in one call, indexed [Media, Civil, Academia].
    function ballotsOfRound(uint256 promiseId, uint32 roundNumber) external view returns (Ballot[3] memory ballots) {
        ballots[0] = _ballots[promiseId][roundNumber][Role.Media];
        ballots[1] = _ballots[promiseId][roundNumber][Role.Civil];
        ballots[2] = _ballots[promiseId][roundNumber][Role.Academia];
    }

    /// @notice Current holders of the three seats, indexed [Media, Civil, Academia].
    function monitors() external view returns (address[3] memory seats) {
        seats[0] = monitorOf[Role.Media];
        seats[1] = monitorOf[Role.Civil];
        seats[2] = monitorOf[Role.Academia];
    }

    /// @notice True when the promise passed its declared deadline and is still open.
    function isOverdue(uint256 promiseId) external view promiseExists(promiseId) returns (bool) {
        Promise storage p = _promises[promiseId];
        return p.status == Status.InProgress && p.deadline != 0 && block.timestamp > p.deadline;
    }
}
