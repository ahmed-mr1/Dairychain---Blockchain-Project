// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DairyModule.sol";

/**
 * @title S5 - FeedSupply
 * @notice A feed supplier registers each feed lot with the hash of its lab analysis.
 *         The lot is then delivered to a farm with a ColdChain handover, and the farm
 *         names the feed lots it used when it delivers milk.
 */
contract FeedSupply is DairyModule {
    constructor(DairyRegistry _registry) DairyModule(_registry) {}

    function produceFeedLot(uint256 kg, string calldata feedType, bytes32 analysisHash)
        external onlyRole(registry.FEED_SUPPLIER_ROLE()) returns (uint256 id)
    {
        if (kg == 0 || analysisHash == bytes32(0)) revert InvalidInput();
        id = registry.createBatch(DairyRegistry.Kind.FEED_LOT, feedType, kg, 0, msg.sender);
        registry.setQualityHash(id, analysisHash);
        registry.setRemaining(id, kg); // kg of feed still available
        registry.log(id, DairyRegistry.Action.FeedProduced, msg.sender, analysisHash);
    }
}
