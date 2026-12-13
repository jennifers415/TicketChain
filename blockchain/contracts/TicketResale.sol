// SPDX-License-Identifier: MIT
pragma solidity ^0.8.39;

import {IRandomnessCoordinator, IRandomnessConsumer} from "./IRandomness.sol";

/// @title TicketResale: proof-of-concept regulated ticket exchange for one fictional event
/// @notice Fixed markup cap on the original price, verified participants (one ticket or entry each),
///         resale by escrowed random draw with refunds for losers, and a simulated venue check.
contract TicketResale is IRandomnessConsumer {
    // Data

    struct Ticket {
        uint256 id;
        uint256 originalPrice; // wei
        address owner;         // organizer until first sale, then the holder
        bool isSold;           // true once the original sale has happened
        bool isListed;         // true while a resale draw is open or awaiting randomness
        uint256 resalePrice;   // wei, 0 when not listed
        bool redeemed;         // true once admitted at the (simulated) venue
        uint256 allocationId;  // active resale draw, 0 if none
    }

    enum Status {
        None,
        Open,               // accepting funded entries until `deadline`
        AwaitingRandomness, // entrant set frozen, randomness requested
        Settled,            // winner chosen, ticket transferred, seller credited
        Cancelled,          // cancelled by seller before any entry, or closed with zero entrants
        Failed              // randomness not delivered in time; everyone refunded
    }

    struct Allocation {
        uint256 id;
        uint256 ticketId;
        address seller;
        uint256 price;         // wei each entrant escrows
        uint256 deadline;      // entries accepted while block.timestamp < deadline
        Status status;
        uint256 requestId;     // randomness request, 0 until requested
        uint256 requestedAt;   // timestamp of the randomness request
        address winner;
        uint256 randomWord;
        address[] entrants;
    }

    uint256 public constant BPS = 10_000;
    /// One ticket or pending draw entry per participant (baseline policy).
    uint256 public constant MAX_PER_PARTICIPANT = 1;
    /// If randomness is not delivered within this time, the draw fails and everyone is refunded.
    uint256 public constant RANDOMNESS_TIMEOUT = 1 hours;

    address public immutable organizer; // also acts as registry authority and admission verifier
    string public eventName;
    uint256 public immutable maxTickets;
    /// Event resale policy, fixed at deployment: max markup over the original price, in basis points.
    uint256 public immutable maxMarkupBps;
    /// Length of each resale entry window, in seconds.
    uint256 public immutable entryWindow;
    IRandomnessCoordinator public immutable randomnessCoordinator;

    uint256 public ticketCount;
    uint256 public allocationCount;
    /// ETH held in escrow for resale draws (not yet settled or refunded).
    uint256 public totalEscrowed;

    mapping(uint256 => Ticket) private tickets;
    mapping(uint256 => Allocation) private allocations;
    mapping(uint256 => uint256) public allocationOfRequest; // requestId => allocationId

    /// Participant registry: wallet <=> opaque participant ID (no personal data on-chain).
    mapping(address => bytes32) public participantOf;
    mapping(bytes32 => address) public walletOf;
    /// Tickets held plus pending draw entries, per participant.
    mapping(bytes32 => uint256) public holdings;
    /// allocationId => participant => entered
    mapping(uint256 => mapping(bytes32 => bool)) public hasEntered;
    /// allocationId => wallet => refund claimed
    mapping(uint256 => mapping(address => bool)) public refundClaimed;

    /// ETH each address has earned and can withdraw (pull-payment pattern).
    mapping(address => uint256) public pendingWithdrawals;

    bool private locked;

    // Events

    event TicketCreated(uint256 indexed ticketId, uint256 originalPrice);
    event ParticipantRegistered(address indexed wallet, bytes32 indexed participantId);
    event TicketPurchased(uint256 indexed ticketId, address indexed buyer, uint256 price);
    event TicketListed(uint256 indexed ticketId, address indexed seller, uint256 resalePrice);
    event AllocationOpened(uint256 indexed allocationId, uint256 indexed ticketId, uint256 price, uint256 deadline);
    event EntrySubmitted(uint256 indexed allocationId, address indexed entrant, bytes32 indexed participantId);
    event ListingCancelled(uint256 indexed ticketId, address indexed seller);
    event RandomnessRequested(uint256 indexed allocationId, uint256 indexed requestId, uint256 entrantCount);
    event RandomnessIgnored(uint256 indexed requestId);
    event TicketResold(uint256 indexed ticketId, address indexed seller, address indexed buyer, uint256 price);
    event AllocationSettled(uint256 indexed allocationId, address indexed winner, uint256 randomWord);
    event AllocationFailed(uint256 indexed allocationId);
    event RefundClaimed(uint256 indexed allocationId, address indexed entrant, uint256 amount);
    event TicketRedeemed(uint256 indexed ticketId, bytes32 indexed participantId);
    event Withdrawal(address indexed account, uint256 amount);

    // Modifiers

    modifier onlyOrganizer() {
        require(msg.sender == organizer, "Only organizer");
        _;
    }

    modifier ticketExists(uint256 ticketId) {
        require(ticketId >= 1 && ticketId <= ticketCount, "Ticket does not exist");
        _;
    }

    modifier onlyTicketOwner(uint256 ticketId) {
        require(tickets[ticketId].owner == msg.sender, "Not ticket owner");
        _;
    }

    modifier nonReentrant() {
        require(!locked, "Reentrant call");
        locked = true;
        _;
        locked = false;
    }

    // Constructor

    /// @param _maxMarkupBps Max resale markup in basis points (0 = face value only, 2000 = 20%)
    /// @param _entryWindow  Resale entry window in seconds
    /// @param _coordinator  Randomness provider (a local mock in this proof of concept)
    constructor(
        string memory _eventName,
        uint256 _maxTickets,
        uint256 _maxMarkupBps,
        uint256 _entryWindow,
        IRandomnessCoordinator _coordinator
    ) {
        require(_maxTickets > 0, "Max tickets must be > 0");
        require(_maxMarkupBps <= BPS, "Markup above 100%");
        require(_entryWindow > 0, "Entry window must be > 0");
        require(address(_coordinator) != address(0), "No randomness coordinator");
        organizer = msg.sender;
        eventName = _eventName;
        maxTickets = _maxTickets;
        maxMarkupBps = _maxMarkupBps;
        entryWindow = _entryWindow;
        randomnessCoordinator = _coordinator;
    }

    // Organizer: tickets and participant registry

    /// @notice Create one new ticket with the given price (in wei).
    function createTicket(uint256 originalPrice) external onlyOrganizer {
        require(ticketCount < maxTickets, "All tickets created");
        require(originalPrice > 0, "Price must be > 0");

        ticketCount++;
        Ticket storage t = tickets[ticketCount];
        t.id = ticketCount;
        t.originalPrice = originalPrice;
        t.owner = organizer;

        emit TicketCreated(ticketCount, originalPrice);
    }

    /// @notice Link a wallet to an opaque participant ID, simulating an external
    ///         identity check. One active wallet per participant; registrations are permanent.
    function registerParticipant(address wallet, bytes32 participantId) external onlyOrganizer {
        require(wallet != address(0) && wallet != organizer, "Invalid wallet");
        require(participantId != bytes32(0), "Invalid participant ID");
        require(participantOf[wallet] == bytes32(0), "Wallet already registered");
        require(walletOf[participantId] == address(0), "Participant already has a wallet");

        participantOf[wallet] = participantId;
        walletOf[participantId] = wallet;
        emit ParticipantRegistered(wallet, participantId);
    }

    function _eligibleParticipant(address wallet) private view returns (bytes32 pid) {
        pid = participantOf[wallet];
        require(pid != bytes32(0), "Not a registered participant");
        require(holdings[pid] < MAX_PER_PARTICIPANT, "Participant limit reached");
    }

    // Original (primary) sale

    /// @notice Buy an unsold ticket from the organizer. Send exactly the original price.
    function buyTicket(uint256 ticketId) external payable ticketExists(ticketId) {
        Ticket storage t = tickets[ticketId];
        require(!t.isSold, "Ticket already sold");
        require(msg.sender != organizer, "Organizer cannot buy");
        bytes32 pid = _eligibleParticipant(msg.sender);
        require(msg.value == t.originalPrice, "Incorrect payment");

        t.owner = msg.sender;
        t.isSold = true;
        holdings[pid]++;
        pendingWithdrawals[organizer] += msg.value;

        emit TicketPurchased(ticketId, msg.sender, msg.value);
    }

    // Resale: randomized draw

    /// @notice Offer your ticket for resale. Opens an entry window at a fixed, capped price.
    function listForResale(uint256 ticketId, uint256 price)
        external
        ticketExists(ticketId)
        onlyTicketOwner(ticketId)
    {
        Ticket storage t = tickets[ticketId];
        require(t.isSold, "Ticket not purchased yet");
        require(!t.redeemed, "Ticket already redeemed");
        require(t.allocationId == 0, "Already listed");
        require(price > 0, "Price must be > 0");
        require(price <= maxResalePrice(ticketId), "Price above resale cap");

        uint256 id = ++allocationCount;
        Allocation storage a = allocations[id];
        a.id = id;
        a.ticketId = ticketId;
        a.seller = msg.sender;
        a.price = price;
        a.deadline = block.timestamp + entryWindow;
        a.status = Status.Open;

        t.isListed = true;
        t.resalePrice = price;
        t.allocationId = id;

        emit TicketListed(ticketId, msg.sender, price);
        emit AllocationOpened(id, ticketId, price, a.deadline);
    }

    /// @notice Withdraw your listing. Only possible before anyone has entered.
    function cancelListing(uint256 ticketId)
        external
        ticketExists(ticketId)
        onlyTicketOwner(ticketId)
    {
        Ticket storage t = tickets[ticketId];
        require(t.isListed, "Ticket not listed");
        Allocation storage a = allocations[t.allocationId];
        require(a.status == Status.Open, "Draw already closed");
        require(a.entrants.length == 0, "Entries already received");

        a.status = Status.Cancelled;
        _clearListing(t);
        emit ListingCancelled(ticketId, msg.sender);
    }

    /// @notice Enter the resale draw for a ticket by escrowing exactly the listing price.
    function enterResaleDraw(uint256 ticketId) external payable ticketExists(ticketId) {
        Ticket storage t = tickets[ticketId];
        require(t.isListed, "Ticket not listed");
        Allocation storage a = allocations[t.allocationId];
        require(a.status == Status.Open && block.timestamp < a.deadline, "Entry window closed");
        require(msg.sender != a.seller, "Seller cannot enter");
        bytes32 pid = _eligibleParticipant(msg.sender);
        require(!hasEntered[a.id][pid], "Already entered");
        require(msg.value == a.price, "Incorrect payment");

        hasEntered[a.id][pid] = true;
        holdings[pid]++; // a pending entry counts toward the participant limit
        a.entrants.push(msg.sender);
        totalEscrowed += msg.value;

        emit EntrySubmitted(a.id, msg.sender, pid);
    }

    /// @notice After the deadline, anyone can close the draw. This freezes the
    ///         entrant set and requests randomness (or ends a draw with no entrants).
    function closeResaleDraw(uint256 ticketId) external ticketExists(ticketId) nonReentrant {
        Ticket storage t = tickets[ticketId];
        require(t.isListed, "Ticket not listed");
        Allocation storage a = allocations[t.allocationId];
        require(a.status == Status.Open, "Draw already closed");
        require(block.timestamp >= a.deadline, "Entry window still open");

        if (a.entrants.length == 0) {
            a.status = Status.Cancelled; // nobody entered: ticket stays with the seller
            _clearListing(t);
            emit ListingCancelled(t.id, a.seller);
            return;
        }

        a.status = Status.AwaitingRandomness;
        a.requestedAt = block.timestamp;
        uint256 requestId = randomnessCoordinator.requestRandomness();
        require(requestId != 0 && allocationOfRequest[requestId] == 0, "Bad request ID");
        a.requestId = requestId;
        allocationOfRequest[requestId] = a.id;

        emit RandomnessRequested(a.id, requestId, a.entrants.length);
    }

    /// @notice Callback from the randomness coordinator. Picks the winner and settles.
    /// @dev Only the coordinator may call. Stale, unknown or repeated callbacks are
    ///      ignored (no revert, no state change), following Chainlink VRF guidance.
    function fulfillRandomness(uint256 requestId, uint256 randomWord) external override {
        require(msg.sender == address(randomnessCoordinator), "Only coordinator");
        uint256 allocId = allocationOfRequest[requestId];
        Allocation storage a = allocations[allocId];
        if (allocId == 0 || a.status != Status.AwaitingRandomness || a.requestId != requestId) {
            emit RandomnessIgnored(requestId);
            return;
        }

        address winner = a.entrants[randomWord % a.entrants.length];
        Ticket storage t = tickets[a.ticketId];

        // Settlement: ownership and seller credit change together.
        a.status = Status.Settled;
        a.winner = winner;
        a.randomWord = randomWord;
        t.owner = winner;
        _clearListing(t);
        holdings[participantOf[a.seller]]--;  // seller no longer holds the ticket
        // winner's pending entry (already counted) becomes the held ticket
        totalEscrowed -= a.price;
        pendingWithdrawals[a.seller] += a.price;

        emit TicketResold(t.id, a.seller, winner, a.price);
        emit AllocationSettled(a.id, winner, randomWord);
    }

    /// @notice If randomness has not arrived within RANDOMNESS_TIMEOUT, anyone can
    ///         fail the draw. The ticket stays with the seller and all entrants are refunded.
    ///         There is no re-request: a new draw needs a new listing and a new entry window.
    function expireResaleDraw(uint256 allocationId) external {
        Allocation storage a = allocations[allocationId];
        require(a.status == Status.AwaitingRandomness, "Not awaiting randomness");
        require(block.timestamp >= a.requestedAt + RANDOMNESS_TIMEOUT, "Randomness not timed out");

        a.status = Status.Failed;
        _clearListing(tickets[a.ticketId]);
        emit AllocationFailed(allocationId);
    }

    /// @notice Losing entrants (or all entrants of a failed draw) recover their full deposit.
    function claimRefund(uint256 allocationId) external nonReentrant {
        Allocation storage a = allocations[allocationId];
        require(a.status == Status.Settled || a.status == Status.Failed, "Draw not finished");
        bytes32 pid = participantOf[msg.sender];
        require(pid != bytes32(0) && hasEntered[allocationId][pid], "Did not enter");
        require(msg.sender != a.winner, "Winner has no refund");
        require(!refundClaimed[allocationId][msg.sender], "Refund already claimed");

        // Effects before interaction
        refundClaimed[allocationId][msg.sender] = true;
        holdings[pid]--;
        totalEscrowed -= a.price;

        (bool success, ) = payable(msg.sender).call{value: a.price}("");
        require(success, "Transfer failed");
        emit RefundClaimed(allocationId, msg.sender, a.price);
    }

    function _clearListing(Ticket storage t) private {
        t.isListed = false;
        t.resalePrice = 0;
        t.allocationId = 0;
    }

    // Simulated admission

    /// @notice Venue check (simulated): the organizer, acting as admission verifier,
    ///         confirms the participant ID presented at the gate matches the ticket owner.
    function redeemTicket(uint256 ticketId, bytes32 participantId)
        external
        onlyOrganizer
        ticketExists(ticketId)
    {
        Ticket storage t = tickets[ticketId];
        require(t.isSold, "Ticket not purchased yet");
        require(!t.redeemed, "Ticket already redeemed");
        require(t.allocationId == 0, "Ticket in a resale draw");
        require(participantId != bytes32(0) && participantOf[t.owner] == participantId, "Participant does not hold this ticket");

        t.redeemed = true;
        emit TicketRedeemed(ticketId, participantId);
    }

    // Withdraw credited ETH

    /// @notice Withdraw all ETH credited to you (organizer revenue or resale proceeds).
    function withdraw() external nonReentrant {
        uint256 amount = pendingWithdrawals[msg.sender];
        require(amount > 0, "Nothing to withdraw");

        pendingWithdrawals[msg.sender] = 0;
        (bool success, ) = payable(msg.sender).call{value: amount}("");
        require(success, "Transfer failed");

        emit Withdrawal(msg.sender, amount);
    }

    // Read functions for the frontend

    function getTicket(uint256 ticketId) external view ticketExists(ticketId) returns (Ticket memory) {
        return tickets[ticketId];
    }

    function getAllTickets() external view returns (Ticket[] memory all) {
        all = new Ticket[](ticketCount);
        for (uint256 i = 0; i < ticketCount; i++) all[i] = tickets[i + 1];
    }

    function getAllocation(uint256 allocationId) external view returns (Allocation memory) {
        require(allocationId >= 1 && allocationId <= allocationCount, "Allocation does not exist");
        return allocations[allocationId];
    }

    /// @notice Every resale draw so far (fine for a small demo event).
    function getAllAllocations() external view returns (Allocation[] memory all) {
        all = new Allocation[](allocationCount);
        for (uint256 i = 0; i < allocationCount; i++) all[i] = allocations[i + 1];
    }

    /// @notice Highest allowed resale price for a ticket: original * (1 + markup).
    function maxResalePrice(uint256 ticketId) public view ticketExists(ticketId) returns (uint256) {
        return (tickets[ticketId].originalPrice * (BPS + maxMarkupBps)) / BPS;
    }

    function remainingTicketsToCreate() external view returns (uint256) {
        return maxTickets - ticketCount;
    }
}
