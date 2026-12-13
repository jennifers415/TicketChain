// SPDX-License-Identifier: MIT
pragma solidity ^0.8.39;

import {IRandomnessCoordinator, IRandomnessConsumer} from "../IRandomness.sol";

/// @notice LOCAL TESTING ONLY, NOT SECURE: stands in for a VRF service with request then later fulfill.
/// @dev The word comes from the previous block hash, so whoever fulfills can predict it; production needs VRF.
///      Anyone may call fulfill(requestId) once per request; nobody can supply the random value directly.
contract MockRandomnessCoordinator is IRandomnessCoordinator {
    struct Request {
        address consumer;
        bool fulfilled;
    }

    uint256 public requestCount;
    mapping(uint256 => Request) public requests;

    event RandomnessRequested(uint256 indexed requestId, address indexed consumer);
    event RandomnessFulfilled(uint256 indexed requestId, uint256 randomWord);

    function requestRandomness() external override returns (uint256 requestId) {
        requestId = ++requestCount;
        requests[requestId] = Request(msg.sender, false);
        emit RandomnessRequested(requestId, msg.sender);
    }

    /// @notice Deliver randomness for a pending request.
    function fulfill(uint256 requestId) external {
        Request storage r = requests[requestId];
        require(r.consumer != address(0), "Unknown request");
        require(!r.fulfilled, "Already fulfilled");

        r.fulfilled = true;
        uint256 randomWord = uint256(
            keccak256(abi.encode(blockhash(block.number - 1), requestId, address(this)))
        );
        IRandomnessConsumer(r.consumer).fulfillRandomness(requestId, randomWord);
        emit RandomnessFulfilled(requestId, randomWord);
    }
}
