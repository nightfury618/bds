pragma solidity ^0.4.25;

/* RouterMirror — the fork-side twin of the mainnet CrossFundsPool router
 * (TQMvFCNyhnCEDBeQ6fGPzLGddzaRw6cso6 = 0x9ddd5737…).
 *
 * Same vocabulary, same entry verb, same payload layout, same owner setter:
 *   0x1129361d(flags, flags, flags, dest, 1, token, 1, source, 1, amount)   ← the hidden verb
 *   0x43733f0c(address)                                                   ← owner-only: set the authorised caller
 *   owner()                                                                ← the deployer (the SR/service account)
 *
 * On mainnet the authorised caller is set by the router's owner; here the owner IS our
 * ExchangeAccount EOA, so the exact same runner drives the exact same flow with no second key —
 * the java-tron way (the local node signs with its own localwitness key).
 */
contract RouterMirror {
    address public owner;
    address public authorised;      // the single authorised caller slot (owner-only setter)
    uint256 public routed;

    event CallerSet(address indexed who, address indexed by);
    event Routed(address indexed source, address indexed dest, address indexed token, uint256 amount);

    function RouterMirror() public {
        owner = msg.sender;
        authorised = msg.sender;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "RouterMirror: not the owner");
        _;
    }

    function setCaller(address who) external onlyOwner {
        authorised = who;
        emit CallerSet(who, msg.sender);
    }

    function canRoute(address who) public view returns (bool) {
        return who == authorised;
    }

    /// The hidden verb: flags(128,192,256) · dest · 1 · token · 1 · source · 1 · amount
    function route(
        uint256, uint256, uint256,
        address dest, uint256,
        address token, uint256,
        address source, uint256,
        uint256 amount
    ) external returns (bool) {
        require(msg.sender == authorised, "RouterMirror: caller not authorised");
        require(dest != address(0) && source != address(0) && token != address(0), "RouterMirror: zero address");
        require(amount > 0, "RouterMirror: zero amount");

        // pull `amount` of `token` from `source` to `dest` — the standard ERC20 pull
        require(
            Token(token).transferFrom(source, dest, amount),
            "RouterMirror: transferFrom failed"
        );
        routed += amount;
        emit Routed(source, dest, token, amount);
        return true;
    }
}

contract Token {
    function transferFrom(address, address, uint256) external returns (bool);
}
