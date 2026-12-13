// SPDX-License-Identifier: MIT
pragma solidity ^0.8.39;

import {IRandomnessCoordinator, IRandomnessConsumer} from "../IRandomness.sol";

/// @notice TEST-ONLY coordinator: delivers any (request ID, word) pair to check unknown, stale and
///         repeated callbacks and to pick winners deterministically. Not used by deploy or frontend.
contract TestRandomnessCoordinator is IRandomnessCoordinator {
    uint256 public requestCount;

    function requestRandomness() external override returns (uint256) {
        return ++requestCount;
    }

    function deliver(IRandomnessConsumer consumer, uint256 requestId, uint256 randomWord) external {
        consumer.fulfillRandomness(requestId, randomWord);
    }
}
