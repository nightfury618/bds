pragma solidity ^0.4.25;

/* JRErc20 — the fork-side JR (Justitia Reputation Token) with the full ERC20 pull surface.
 * Same token the genesis "JustitiaRight" represents, but mintable by its deployer so the
 * local ExchangeAccount EOA can hold and approve — which is what lets the router mirror run
 * the identical flow to the one the mainnet CrossFundsPool runs (transferFrom source→dest),
 * signed by our own key, with no second PK.
 */
contract JRErc20 {
    string public name = "Justitia Reputation";
    string public symbol = "JR";
    uint8 public decimals = 6;
    uint256 public totalSupply;

    mapping(address => uint256) public balances;
    mapping(address => mapping(address => uint256)) public allowances;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    function mint(address to, uint256 amount) public {
        require(msg.sender == deployer, "JRErc20: not the deployer");
        totalSupply += amount;
        balances[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    address public deployer;

    function JRErc20() public {
        deployer = msg.sender;
    }

    function approve(address spender, uint256 amount) public returns (bool) {
        allowances[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function allowance(address owner, address spender) public view returns (uint256) {
        return allowances[owner][spender];
    }

    function transfer(address to, uint256 amount) public returns (bool) {
        require(balances[msg.sender] >= amount, "JRErc20: insufficient balance");
        balances[msg.sender] -= amount;
        balances[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) public returns (bool) {
        require(balances[from] >= amount, "JRErc20: insufficient balance");
        require(allowances[from][msg.sender] >= amount, "JRErc20: insufficient allowance");
        allowances[from][msg.sender] -= amount;
        balances[from] -= amount;
        balances[to] += amount;
        emit Transfer(from, to, amount);
        return true;
    }
}
