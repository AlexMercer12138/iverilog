module runtime;
  logic [7:0] memory [0:0];
  integer seed;

  initial begin
    if (!$value$plusargs("seed=%d", seed)) seed = -1;
    $readmemh("runtime/vectors.hex", memory);
    $dumpfile("dump.vcd");
    $dumpvars(0, runtime);
    #10;
    $display("seed=%0d value=%02x", seed, memory[0]);
    $finish;
  end
endmodule
