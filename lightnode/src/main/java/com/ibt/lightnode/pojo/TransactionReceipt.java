package com.ibt.lightnode.pojo;

import java.util.ArrayList;
import java.util.List;

/**
 * @BelongsProject: lightnode
 * @BelongsPackage: com.ibt.lightnode.pojo
 * @Author: keer
 * @CreateTime: 2020-04-05 14:44
 * @Description: eth_getTransactionReceipt接口返回值
 */
public class TransactionReceipt {
    private String blockHash;
    private String blockNumber;
    private String transactionHash;
    private String transactionIndex;
    private String from;
    private String to;
    private byte[] root;
    private long status;
    private long cumulativeGasUsed;
    private byte[] logsBloom;
    private ArrayList<Log> logs;
    private byte[] contractAddress;
    private long gasUsed;

    public TransactionReceipt() {
    }

    public String getBlockHash() {
        return blockHash;
    }

    public void setBlockHash(String blockHash) {
        this.blockHash = blockHash;
    }

    public String getBlockNumber() {
        return blockNumber;
    }

    public void setBlockNumber(String blockNumber) {
        this.blockNumber = blockNumber;
    }

    public String getTransactionHash() {
        return transactionHash;
    }

    public void setTransactionHash(String transactionHash) {
        this.transactionHash = transactionHash;
    }

    public String getTransactionIndex() {
        return transactionIndex;
    }

    public void setTransactionIndex(String transactionIndex) {
        this.transactionIndex = transactionIndex;
    }

    public String getFrom() {
        return from;
    }

    public void setFrom(String from) {
        this.from = from;
    }

    public String getTo() {
        return to;
    }

    public void setTo(String to) {
        this.to = to;
    }

    public byte[] getRoot() {
        return root;
    }

    public void setRoot(byte[] root) {
        this.root = root;
    }

    public long getStatus() {
        return status;
    }

    public void setStatus(String status) {
        this.status = hex(status);
    }

    /**
     * The justitia gateway returns hex quantities with or without the "0x" prefix
     * (and fastjson normalises them to bare hex), so strip an optional prefix first.
     */
    private static long hex(String value) {
        String v = value == null ? "0" : value.trim();
        if (v.startsWith("0x") || v.startsWith("0X")) {
            v = v.substring(2);
        }
        if (v.isEmpty()) {
            return 0L;
        }
        // gas quantities are unsigned 64-bit on the wire: parse as BigInteger and keep the low 64 bits
        java.math.BigInteger bi = new java.math.BigInteger(v, 16);
        return bi.longValue();
    }

    public long getCumulativeGasUsed() {
        return cumulativeGasUsed;
    }

    public void setCumulativeGasUsed(String cumulativeGasUsed) {
        this.cumulativeGasUsed = hex(cumulativeGasUsed);
    }

    public byte[] getLogsBloom() {
        return logsBloom;
    }

    public void setLogsBloom(byte[] logsBloom) {
        this.logsBloom = logsBloom;
    }

    public ArrayList<Log> getLogs() {
        return logs;
    }

    public void setLogs(ArrayList<Log> logs) {
        this.logs = logs;
    }

    public byte[] getContractAddress() {
        return contractAddress;
    }

    public void setContractAddress(String contractAddress) {
        if (contractAddress == null) {
            this.contractAddress = new byte[0];
            return;
        }
        String v = contractAddress.trim();
        if (v.startsWith("0x") || v.startsWith("0X")) {
            v = v.substring(2);
        }
        this.contractAddress = v.getBytes();
    }

    public long getGasUsed() {
        return gasUsed;
    }

    public void setGasUsed(String gasUsed) {
        this.gasUsed = hex(gasUsed);
    }
}
