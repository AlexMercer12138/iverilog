`include "defines.svh"

module tb;
  logic [`WASM_TEST_WIDTH-1:0] value;

  dut dut_i(.value(value));

  initial begin
    #1;
    $display("multifile=%02x", value);
    $finish;
  end
endmodule
